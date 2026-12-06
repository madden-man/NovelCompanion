import { ACCOUNTS, API } from '../../shared/domain/music/spotify';
import type { FakeSpotify } from '../../shared/ipcMusic';

/**
 * A61 (MU-10, D10), tests only: a stand-in for `fetch` that answers every
 * url the real layer asks (`src/main/music/spotify.ts`) from a
 * `FakeSpotify`, so no test reaches Spotify. Set through `test.music` on the
 * desk, or the `NOVEL_COMPANION_TEST_MUSIC` environment variable where the
 * test seams are honoured (the web test server). Refresh tokens rotate: one
 * spent is refused with `invalid_grant`, as Spotify does.
 */

/** A 1x1 PNG, the answer for every cover url. */
export const TINY_PNG = new Uint8Array(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64',
  ),
);

/** The Retry-After a fake 429 carries, in seconds. */
export const FAKE_RETRY_AFTER = 240;
const PAGE = 50;

/** The device a woken Spotify lists when `playAfterWake` is set. */
export const WOKEN_DEVICE = {
  id: 'fake-woken-computer',
  name: 'This Mac',
  type: 'Computer',
  isActive: false,
  isRestricted: false,
};

type Init = RequestInit | undefined;

const reply = (status: number, body?: unknown, headers: Record<string, string> = {}) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
  });

export class FakeSpotifyServer {
  /** Every call, as `METHOD path` (the API's path, or the full url for a cover). */
  readonly calls: string[] = [];
  private spent = new Set<string>();
  private issued = 0;
  private woken = false;

  constructor(
    public spec: FakeSpotify,
    /** Statuses a playlist's items read answers instead of its items (429 carries Retry-After). */
    public refuse: Record<string, number> = {},
  ) {}

  /** `spotify:` was opened: a woken Spotify lists its device. */
  wake(): void {
    this.woken = true;
  }

  readonly fetch = (input: string | URL | Request, init?: Init): Promise<Response> =>
    Promise.resolve(this.answer(input, init));

  private answer(input: string | URL | Request, init: Init): Response {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    if (href.startsWith(`${ACCOUNTS}/api/token`)) {
      this.calls.push(`${method} /api/token`);
      return this.token(new URLSearchParams(String(init?.body ?? '')));
    }
    if (!href.startsWith(API)) {
      this.calls.push(`${method} ${href}`);
      return new Response(TINY_PNG, { status: 200, headers: { 'Content-Type': 'image/png' } });
    }
    const url = new URL(href);
    const path = url.pathname.slice(new URL(API).pathname.length);
    this.calls.push(`${method} ${path}`);
    const offset = Number(url.searchParams.get('offset') ?? 0) || 0;
    const nextOf = (total: number) =>
      offset + PAGE < total ? `${API}${path}?limit=${PAGE}&offset=${offset + PAGE}` : null;
    if (path === '/me') {
      return reply(200, { id: this.spec.account.id, display_name: this.spec.account.name });
    }
    if (path === '/me/playlists') {
      const all = this.spec.playlists;
      return reply(200, {
        next: nextOf(all.length),
        items: all.slice(offset, offset + PAGE).map((p) => ({
          id: p.id,
          name: p.name,
          uri: p.uri || `spotify:playlist:${p.id}`,
          snapshot_id: p.snapshotId,
          images: p.imageUrl ? [{ url: p.imageUrl, width: 300 }] : [],
          owner: { id: p.ownerId ?? this.spec.account.id },
          items: { total: p.total },
        })),
      });
    }
    const items = /^\/playlists\/([^/]+)\/items$/.exec(path);
    if (items) {
      const id = decodeURIComponent(items[1] ?? '');
      const status = this.refuse[id];
      if (status) {
        return reply(
          status,
          { error: { status, message: 'Refused' } },
          status === 429 ? { 'Retry-After': String(FAKE_RETRY_AFTER) } : {},
        );
      }
      const list = this.spec.items[id];
      if (!list) return reply(404, { error: { status: 404, message: 'Not found' } });
      return reply(200, {
        next: nextOf(list.length),
        items: list.slice(offset, offset + PAGE).map((t) => ({
          item: {
            type: t.type ?? 'track',
            uri: t.uri,
            album: {
              uri: t.albumUri,
              name: t.album,
              images: t.imageUrl ? [{ url: t.imageUrl, width: 300 }] : [],
            },
            artists: [{ name: t.artist }],
          },
        })),
      });
    }
    if (path === '/me/player/devices') {
      const listed = this.spec.devices.length
        ? this.spec.devices
        : this.woken && this.spec.playAfterWake
          ? [WOKEN_DEVICE]
          : [];
      return reply(200, {
        devices: listed.map((d) => ({
          id: d.id,
          name: d.name,
          type: d.type,
          is_active: d.isActive,
          is_restricted: d.isRestricted,
        })),
      });
    }
    if (path === '/me/player/play' && method === 'PUT') return this.play(String(init?.body ?? ''));
    if (path === '/me/player/shuffle' && method === 'PUT') return reply(204);
    if (path === '/me/player/currently-playing') {
      const now = this.spec.now;
      if (!now) return reply(204);
      return reply(200, {
        is_playing: now.isPlaying,
        context: now.contextUri ? { uri: now.contextUri } : null,
        item: {
          album: {
            uri: now.albumUri,
            name: now.album,
            images: now.coverUrl ? [{ url: now.coverUrl, width: 300 }] : [],
          },
          artists: [{ name: now.artist }],
        },
      });
    }
    return reply(404, { error: { status: 404, message: 'Not found' } });
  }

  private token(body: URLSearchParams): Response {
    if (body.get('grant_type') === 'refresh_token') {
      const old = body.get('refresh_token') ?? '';
      if (!old || this.spent.has(old)) return reply(400, { error: 'invalid_grant' });
      this.spent.add(old);
    } else if (!body.get('code')) {
      return reply(400, { error: 'invalid_request' });
    }
    this.issued++;
    return reply(200, {
      access_token: `fake-access-${this.issued}`,
      refresh_token: `fake-refresh-${this.issued}`,
      expires_in: 3600,
    });
  }

  private play(text: string): Response {
    const answer = this.spec.play;
    if (answer === 'playing') {
      this.playing(text);
      return reply(204);
    }
    if (answer === 'no-device') {
      return reply(404, {
        error: {
          status: 404,
          message: 'Player command failed: No active device found',
          reason: 'NO_ACTIVE_DEVICE',
        },
      });
    }
    if (answer === 'not-premium') {
      return reply(403, {
        error: {
          status: 403,
          message: 'Player command failed: Premium required',
          reason: 'PREMIUM_REQUIRED',
        },
      });
    }
    if (answer === 'not-found') {
      return reply(404, { error: { status: 404, message: 'Track not found in context' } });
    }
    if (answer === 'gateway') return reply(502, { error: { status: 502, message: 'Bad gateway' } });
    return reply(
      answer,
      { error: { status: answer, message: 'Refused' } },
      answer === 429 ? { 'Retry-After': String(FAKE_RETRY_AFTER) } : {},
    );
  }

  /** A play that landed: what is playing becomes that album, from that playlist. */
  private playing(text: string): void {
    let body: { context_uri?: string; offset?: { uri?: string; position?: number } } = {};
    try {
      body = JSON.parse(text) as typeof body;
    } catch {
      return;
    }
    const id = body.context_uri?.replace(/^spotify:playlist:/, '') ?? '';
    const list = this.spec.items[id] ?? [];
    const at = body.offset?.position;
    const track =
      at !== undefined ? list[at] : (list.find((t) => t.uri === body.offset?.uri) ?? list[0]);
    if (!track) return;
    this.spec.now = {
      albumUri: track.albumUri,
      album: track.album,
      artist: track.artist,
      coverUrl: track.imageUrl,
      isPlaying: true,
      ...(body.context_uri ? { contextUri: body.context_uri } : {}),
    };
  }
}
