import {
  ACCOUNTS,
  API,
  CLIENT_ID,
  MY_PLAYLISTS_PATH,
  parseDevices,
  parseMyPlaylists,
  parseNowPlaying,
  pickDevice,
  playBody,
  playlistItemsPath,
} from '../../shared/domain/music/spotify';
import type {
  Album,
  Device,
  DeviceTarget,
  ListedPlaylist,
  MyPlaylist,
  NowPlaying,
  PlayResult,
  PlaylistItem,
  Tokens,
} from '../../shared/domain/music/spotify';
import {
  EXPIRED_LINE,
  NO_CONNECTION_LINE,
  REFUSED_LINE,
  SLOW_LINE,
  UNREADABLE_LINE,
  SPOTIFY_REFUSED_LINE,
} from '../../shared/domain/music/lines';

/**
 * A61 (MU-1 to MU-6): FlowState's fetch layer (`src/music/spotify.ts`),
 * ported almost line for line into main with the fetch and a timeout
 * injected, as `src/main/words/datamuse.ts` does. Every failure is a plain
 * line (NF-3): no status code alone, driver message or stack reaches a screen.
 * One instance per side: its refresh runs one at a time.
 */

/** How long a call waits before it gives up. */
export const SPOTIFY_TIMEOUT_MS = 15_000;
/** How long a play waits. */
export const PLAY_TIMEOUT_MS = 10_000;
/**
 * The function's budget: Netlify ends a request at 10 s, so on the function a
 * play waits at most 6 s, every other call 3 s, and a 5xx gets the one look
 * and no second play (`retryGateway` false in `playAlbum`).
 */
export const FUNCTION_PLAY_TIMEOUT_MS = 6000;
export const FUNCTION_TIMEOUT_MS = 3000;
/**
 * The function's play is one clock: a refresh, the device list, the play,
 * the 0.9 s wait and the look all end by 9 s from the request's start, each
 * call's wait cut to what is left (`within`), so the whole answers inside
 * Netlify's 10 s.
 */
export const FUNCTION_PLAY_DEADLINE_MS = 9000;
/** How long to give Spotify's player after a 5xx before looking whether the play landed anyway (V14). */
export const GATEWAY_WAIT_MS = 900;

/** A refused token call. invalid_grant: the refresh token is spent or revoked. */
export class TokenError extends Error {
  override name = 'TokenError';
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code === 'invalid_grant' ? EXPIRED_LINE : REFUSED_LINE);
  }
}

/**
 * A Web API answer that was not ok. 401: the access token ran out early,
 * refresh and try once more. 429: Spotify asks for a pause; `retryAfter` is
 * its Retry-After in seconds, and nothing asks again by itself.
 */
export class ApiError extends Error {
  override name = 'ApiError';
  constructor(
    readonly status: number,
    readonly retryAfter?: number,
    line: string = SPOTIFY_REFUSED_LINE,
  ) {
    super(line);
  }
}

/** Spotify could not be reached, or took too long. */
export class OfflineError extends Error {
  override name = 'OfflineError';
  constructor(slow: boolean, options?: { cause: unknown }) {
    super(slow ? SLOW_LINE : NO_CONNECTION_LINE, options);
  }
}

/** Spotify answered with something that is not what it promised. */
export class UnreadableError extends Error {
  override name = 'UnreadableError';
  constructor(options?: { cause: unknown }) {
    super(UNREADABLE_LINE, options);
  }
}

export type PlayAlbum = Pick<Album, 'firstTrackUri' | 'firstTrackAt'> & { albumUri?: string };

export interface SpotifyDeps {
  fetchImpl: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
  playTimeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** The signal that ends a call after `ms`; `AbortSignal.timeout` unless a test watches the waits. */
  timeout?: (ms: number) => AbortSignal;
}

const isTimeout = (e: unknown): boolean =>
  e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');

const refused = (r: Response, line?: string): ApiError => {
  const after = Number(r.headers.get('Retry-After'));
  return new ApiError(
    r.status,
    r.status === 429 && Number.isFinite(after) && after > 0 ? after : undefined,
    line,
  );
};

async function json(r: Response): Promise<unknown> {
  try {
    return await r.json();
  } catch (e) {
    throw new UnreadableError({ cause: e });
  }
}

const reasonOf = async (r: Response): Promise<string> => {
  try {
    const j = (await r.json()) as { error?: { reason?: unknown; message?: unknown } } | null;
    return `${String(j?.error?.reason ?? '')} ${String(j?.error?.message ?? '')}`;
  } catch {
    return '';
  }
};

/**
 * The Web API and the accounts service. `within(deadline)` is the same side
 * (one refresh at a time still) with every wait cut to end by `deadline`.
 */
export type Spotify = ReturnType<typeof layer> & { within(deadline: number): Spotify };

/** The refresh one side runs at a time, shared by its deadline views. */
interface RefreshLock {
  refreshing: Promise<Tokens> | null;
}

/** The Web API and the accounts service, over the given fetch. */
export function createSpotify(deps: SpotifyDeps): Spotify {
  const lock: RefreshLock = { refreshing: null };
  const make = (deadline: number | null): Spotify => ({
    ...layer(deps, lock, deadline),
    within: (at: number) => make(deadline === null ? at : Math.min(deadline, at)),
  });
  return make(null);
}

function layer(deps: SpotifyDeps, lock: RefreshLock, deadline: number | null) {
  const now = deps.now ?? Date.now;
  const timeoutMs = deps.timeoutMs ?? SPOTIFY_TIMEOUT_MS;
  const playTimeoutMs = deps.playTimeoutMs ?? PLAY_TIMEOUT_MS;
  const sleepFor = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const timeout = deps.timeout ?? ((ms: number) => AbortSignal.timeout(ms));
  /** What is left before the deadline; all the time there is with none. */
  const left = (): number => (deadline === null ? Infinity : deadline - now());
  const sleep = (ms: number) => sleepFor(Math.max(0, Math.min(ms, left())));

  async function send(url: string, init: RequestInit, wait = timeoutMs): Promise<Response> {
    const cut = Math.min(wait, left());
    // Past the deadline nothing more is asked: the answer is "too long", as a timeout's is.
    if (cut <= 0) throw new OfflineError(true);
    try {
      return await deps.fetchImpl(url, { ...init, signal: timeout(cut) });
    } catch (e) {
      throw new OfflineError(isTimeout(e), { cause: e });
    }
  }

  async function tokenCall(body: Record<string, string>): Promise<Tokens> {
    const r = await send(`${ACCOUNTS}/api/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: CLIENT_ID, ...body }).toString(),
    });
    if (!r.ok) {
      const j = (await r.json().catch(() => ({}))) as { error?: unknown };
      throw new TokenError(r.status, String(j?.error ?? ''));
    }
    const j = (await json(r)) as {
      access_token?: unknown;
      refresh_token?: unknown;
      expires_in?: unknown;
    };
    if (typeof j?.access_token !== 'string') throw new UnreadableError();
    const expiresIn = typeof j.expires_in === 'number' ? j.expires_in : 3600;
    return {
      accessToken: j.access_token,
      // PKCE rotates refresh tokens; keep the old one if none came back.
      refreshToken:
        typeof j.refresh_token === 'string' ? j.refresh_token : (body.refresh_token ?? ''),
      // Refreshed 30 s before it runs out (MU-1).
      expiresAt: now() + (expiresIn - 30) * 1000,
    };
  }

  const exchangeCode = (code: string, verifier: string, redirect: string) =>
    tokenCall({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirect,
      code_verifier: verifier,
    });

  const refresh = (t: Tokens) =>
    tokenCall({ grant_type: 'refresh_token', refresh_token: t.refreshToken });

  // One refresh at a time: Spotify may rotate the refresh token, so a second refresh racing the
  // first would spend a token that is already gone. The lock is the side's, shared by its views.
  async function fresh(t: Tokens, save: (t: Tokens) => Promise<void>, force = false) {
    if (!force && now() < t.expiresAt) return t;
    lock.refreshing ??= refresh(t)
      .then(async (n) => {
        await save(n);
        return n;
      })
      .finally(() => {
        lock.refreshing = null;
      });
    return lock.refreshing;
  }

  const api = (t: Tokens, path: string, init: RequestInit = {}, wait?: number) =>
    send(
      `${API}${path}`,
      {
        ...init,
        headers: { Authorization: `Bearer ${t.accessToken}`, ...(init.headers ?? {}) },
      },
      wait,
    );

  const pathOf = (next: unknown): string | null =>
    typeof next === 'string' && next ? next.replace(API, '') : null;

  /** The signed-in account: its id (whose playlists are its own) and its display name. */
  async function account(t: Tokens): Promise<{ id: string; name: string }> {
    const r = await api(t, '/me');
    if (!r.ok) throw refused(r);
    const j = (await json(r)) as { id?: unknown; display_name?: unknown } | null;
    return { id: String(j?.id ?? ''), name: String(j?.display_name ?? j?.id ?? '') };
  }

  /** The playlists the account owns, in Spotify's order, every page followed. */
  async function readMyPlaylists(t: Tokens): Promise<MyPlaylist[]> {
    const mine = (await account(t)).id;
    const all: (ListedPlaylist | null)[] = [];
    let url: string | null = MY_PLAYLISTS_PATH;
    while (url) {
      const r = await api(t, url);
      if (!r.ok) throw refused(r);
      const j = (await json(r)) as { items?: unknown; next?: unknown } | null;
      all.push(...((Array.isArray(j?.items) ? j.items : []) as (ListedPlaylist | null)[]));
      url = pathOf(j?.next);
    }
    return parseMyPlaylists(all, mine);
  }

  /** Every page of a playlist, one after another. A refused page (a 429 included) stops the read. */
  async function readPlaylistItems(t: Tokens, id: string): Promise<PlaylistItem[]> {
    const items: PlaylistItem[] = [];
    let url: string | null = playlistItemsPath(id);
    while (url) {
      const r = await api(t, url);
      if (!r.ok) throw refused(r);
      const j = (await json(r)) as { items?: unknown; next?: unknown } | null;
      items.push(...((Array.isArray(j?.items) ? j.items : []) as PlaylistItem[]));
      url = pathOf(j?.next);
    }
    return items;
  }

  /** A cover's bytes and type, from where Spotify keeps it (no token). */
  async function fetchCover(url: string): Promise<{ bytes: Uint8Array; type: string }> {
    const r = await send(url, {});
    if (!r.ok) throw refused(r);
    try {
      const bytes = new Uint8Array(await r.arrayBuffer());
      return {
        bytes,
        type: (r.headers.get('Content-Type') ?? 'image/jpeg').split(';')[0]?.trim() || 'image/jpeg',
      };
    } catch (e) {
      throw new UnreadableError({ cause: e });
    }
  }

  async function devices(t: Tokens): Promise<Device[]> {
    const r = await api(t, '/me/player/devices');
    if (!r.ok) throw refused(r);
    return parseDevices(await json(r));
  }

  async function nowPlaying(t: Tokens): Promise<NowPlaying> {
    const r = await api(t, '/me/player/currently-playing');
    if (r.status === 204) return null;
    if (!r.ok) throw refused(r);
    const text = await r.text().catch(() => '');
    if (!text.trim()) return null;
    try {
      return parseNowPlaying(JSON.parse(text));
    } catch (e) {
      throw new UnreadableError({ cause: e });
    }
  }

  /** One play call: the playlist from the album's first song (by its uri, or by its place), on a device. */
  async function playFromAlbum(
    t: Tokens,
    playlistUri: string,
    album: PlayAlbum,
    deviceId?: string,
    byPlace = false,
  ): Promise<PlayResult> {
    const r = await api(
      t,
      `/me/player/play${deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : ''}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          playBody(playlistUri, album.firstTrackUri, byPlace ? album.firstTrackAt : undefined),
        ),
      },
      playTimeoutMs,
    );
    if (r.status === 204 || r.status === 200 || r.status === 202) return 'playing';
    const why = await reasonOf(r);
    if (r.status === 404) return !why.trim() || /device/i.test(why) ? 'no-device' : 'not-found';
    if (r.status === 403 && (!why.trim() || /premium/i.test(why))) return 'not-premium';
    if (r.status === 400 && /offset|track|uri|position/i.test(why)) return 'not-found';
    throw refused(r);
  }

  /** True when Spotify is now playing this playlist, at this album (a play answered with a 5xx may land). */
  async function landed(t: Tokens, playlistUri: string, album: PlayAlbum): Promise<boolean> {
    try {
      const np = await nowPlaying(t);
      return (
        !!np && np.contextUri === playlistUri && (!album.albumUri || np.albumUri === album.albumUri)
      );
    } catch {
      return false;
    }
  }

  /**
   * A cover clicked (V9, V14): the playlist from the album's first song on
   * this device's own Spotify by its id; a song Spotify will not start by uri
   * is tried by its place; a 5xx waits, looks, and plays once more by place;
   * a second 5xx is the plain line. Shuffle goes off after a play.
   * 'no-device' when this device's Spotify is not listed. `retryGateway`
   * false (the function) looks once after a 5xx and never plays again.
   */
  async function playAlbum(
    t: Tokens,
    playlistUri: string,
    album: PlayAlbum,
    target: DeviceTarget,
    waitMs = GATEWAY_WAIT_MS,
    retryGateway = true,
  ): Promise<PlayResult> {
    const device = pickDevice(await devices(t), target)?.id;
    if (!device) return 'no-device';
    const once = async (byPlace = false): Promise<PlayResult | 'gateway'> => {
      try {
        return await playFromAlbum(t, playlistUri, album, device, byPlace);
      } catch (e) {
        if (e instanceof ApiError && e.status >= 500) return 'gateway';
        throw e;
      }
    };
    let r = await once();
    if (r === 'gateway') {
      await sleep(waitMs);
      if (await landed(t, playlistUri, album)) r = 'playing';
      else if (!retryGateway) throw new ApiError(502);
      else r = await once(album.firstTrackAt !== undefined);
      if (r === 'gateway') throw new ApiError(502);
    }
    if (r === 'not-found' && album.firstTrackAt !== undefined) r = await once(true);
    if (r === 'gateway') throw new ApiError(502);
    if (r === 'playing') {
      await api(t, `/me/player/shuffle?state=false&device_id=${encodeURIComponent(device)}`, {
        method: 'PUT',
      }).catch(() => undefined);
    }
    return r;
  }

  return {
    tokenCall,
    exchangeCode,
    refresh,
    fresh,
    account,
    readMyPlaylists,
    readPlaylistItems,
    fetchCover,
    devices,
    nowPlaying,
    playFromAlbum,
    playAlbum,
  };
}
