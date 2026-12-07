import { describe, expect, test } from 'vitest';
import {
  ApiError,
  FUNCTION_PLAY_DEADLINE_MS,
  FUNCTION_PLAY_TIMEOUT_MS,
  FUNCTION_TIMEOUT_MS,
  OfflineError,
  TokenError,
  UnreadableError,
  createSpotify,
} from '../../src/main/music/spotify';
import type { Tokens } from '../../src/shared/domain/music/spotify';
import {
  EXPIRED_LINE,
  NO_CONNECTION_LINE,
  REFUSED_LINE,
  SLOW_LINE,
  SPOTIFY_REFUSED_LINE,
} from '../../src/shared/domain/music/lines';
import { looksRaw } from '../../src/shared/errors';

/** A61 (MU-1 to MU-6): FlowState's fetch layer in main, on a recording fetch. */

type Answer =
  { status?: number; body?: unknown; headers?: Record<string, string> } | 'down' | 'slow';
type Seen = { method: string; url: string; body: string };

function rig(answer: (s: Seen) => Answer, clock = { now: 0 }) {
  const seen: Seen[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const s = {
      method: (init?.method ?? 'GET').toUpperCase(),
      url: String(input),
      body: String(init?.body ?? ''),
    };
    seen.push(s);
    const a = answer(s);
    if (a === 'down') throw new TypeError('fetch failed');
    if (a === 'slow') throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    return new Response(a.body === undefined ? null : JSON.stringify(a.body), {
      status: a.status ?? 200,
      headers: { 'Content-Type': 'application/json', ...a.headers },
    });
  }) as typeof fetch;
  const slept: number[] = [];
  const spotify = createSpotify({
    fetchImpl,
    now: () => clock.now,
    sleep: async (ms) => void slept.push(ms),
  });
  return { spotify, seen, slept, clock };
}

const T: Tokens = { accessToken: 'a1', refreshToken: 'r1', expiresAt: 10_000 };
const path = (s: Seen) => s.url.replace('https://api.spotify.com/v1', '');
const desk = { kind: 'desk' as const, hostName: 'Mac' };
const computer = {
  devices: [{ id: 'dev-1', name: 'Mac', type: 'Computer', is_active: false, is_restricted: false }],
};

describe('MU-1 the tokens', () => {
  test('MU-1 a traded code is refreshed 30 s before it runs out, and once', async () => {
    let n = 0;
    const { spotify, seen, clock } = rig(() => ({
      body: { access_token: `a${++n}`, refresh_token: `r${n}`, expires_in: 3600 },
    }));
    const t = await spotify.exchangeCode('code-1', 'verifier', 'http://127.0.0.1:8471/spotify');
    expect(t).toEqual({ accessToken: 'a1', refreshToken: 'r1', expiresAt: 3_570_000 });
    const sent = new URLSearchParams(seen[0]!.body);
    expect(sent.get('grant_type')).toBe('authorization_code');
    expect(sent.get('code_verifier')).toBe('verifier');
    expect(sent.get('redirect_uri')).toBe('http://127.0.0.1:8471/spotify');
    expect(sent.get('client_secret')).toBeNull();
    const saved: Tokens[] = [];
    const save = async (x: Tokens) => void saved.push(x);
    clock.now = 3_569_999;
    expect(await spotify.fresh(t, save)).toBe(t);
    expect(seen).toHaveLength(1);
    clock.now = 3_570_000;
    const next = await spotify.fresh(t, save);
    expect(next.accessToken).toBe('a2');
    expect(saved).toEqual([next]);
    expect(seen).toHaveLength(2);
    expect(new URLSearchParams(seen[1]!.body).get('refresh_token')).toBe('r1');
  });

  test('MU-1 two fresh calls at once share one refresh', async () => {
    const { spotify, seen, clock } = rig(() => ({
      body: { access_token: 'a2', expires_in: 3600 },
    }));
    clock.now = 20_000;
    const save = async () => undefined;
    const [x, y] = await Promise.all([spotify.fresh(T, save), spotify.fresh(T, save)]);
    expect(seen).toHaveLength(1);
    expect(x).toBe(y);
    // No refresh token came back: the old one is kept.
    expect(x.refreshToken).toBe('r1');
  });

  test('MU-1 NF-3 a refused refresh is a TokenError in plain words; invalid_grant says the session ended', async () => {
    const { spotify } = rig(() => ({ status: 400, body: { error: 'invalid_grant' } }));
    const e = await spotify.refresh(T).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(TokenError);
    expect((e as TokenError).code).toBe('invalid_grant');
    expect((e as Error).message).toBe(EXPIRED_LINE);
    const other = rig(() => ({ status: 400, body: { error: 'invalid_request' } }));
    const e2 = await other.spotify.exchangeCode('c', 'v', 'r').catch((x: unknown) => x);
    expect((e2 as Error).message).toBe(REFUSED_LINE);
  });
});

describe('MU-2 MU-3 the reads', () => {
  test('MU-2 readMyPlaylists asks /me, then follows next through every page', async () => {
    const { spotify, seen } = rig((s) => {
      const p = path(s);
      if (p === '/me') return { body: { id: 'me', display_name: 'Tommy' } };
      if (p.startsWith('/me/playlists?limit=50&fields='))
        return {
          body: {
            items: [{ id: 'p1', name: 'one', uri: 'u1', snapshot_id: 's', owner: { id: 'me' } }],
            next: 'https://api.spotify.com/v1/me/playlists?offset=50&limit=50',
          },
        };
      return {
        body: {
          items: [{ id: 'p2', name: 'two', uri: 'u2', snapshot_id: 's', owner: { id: 'me' } }],
          next: null,
        },
      };
    });
    const list = await spotify.readMyPlaylists(T);
    expect(list.map((p) => [p.id, p.order])).toEqual([
      ['p1', 0],
      ['p2', 1],
    ]);
    expect(seen.map(path)).toEqual([
      '/me',
      '/me/playlists?limit=50&fields=next,items(id,name,uri,snapshot_id,images,owner(id),items(total),tracks(total))',
      '/me/playlists?offset=50&limit=50',
    ]);
    expect(seen[0]!.url).toBe('https://api.spotify.com/v1/me');
  });

  test('MU-3 readPlaylistItems reads every page, the item key and the old track key', async () => {
    const tr = (uri: string) => ({
      uri,
      album: { uri: `al-${uri}`, name: 'A', images: [] },
      artists: [{ name: 'X' }],
    });
    const { spotify, seen } = rig((s) =>
      path(s).includes('offset')
        ? { body: { items: [{ track: tr('t2') }], next: null } }
        : {
            body: {
              items: [{ item: tr('t1') }],
              next: 'https://api.spotify.com/v1/playlists/p1/items?offset=50',
            },
          },
    );
    const items = await spotify.readPlaylistItems(T, 'p1');
    expect(items).toEqual([{ item: tr('t1') }, { track: tr('t2') }]);
    expect(path(seen[0]!)).toMatch(/^\/playlists\/p1\/items\?limit=50&fields=/);
    expect(seen.every((s) => s.method === 'GET')).toBe(true);
  });

  test('MU-2 a 429 carries its Retry-After; a page refused stops the read', async () => {
    const { spotify } = rig(() => ({ status: 429, headers: { 'Retry-After': '240' } }));
    const e = await spotify.readPlaylistItems(T, 'p1').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).status).toBe(429);
    expect((e as ApiError).retryAfter).toBe(240);
    const other = rig(() => ({ status: 403 }));
    const e2 = await other.spotify.readMyPlaylists(T).catch((x: unknown) => x);
    expect((e2 as ApiError).retryAfter).toBeUndefined();
  });

  test('NF-3 no connection, a slow answer and an unreadable answer are each a plain line', async () => {
    const down = await rig(() => 'down')
      .spotify.account(T)
      .catch((x: unknown) => x);
    expect(down).toBeInstanceOf(OfflineError);
    expect((down as Error).message).toBe(NO_CONNECTION_LINE);
    const slow = await rig(() => 'slow')
      .spotify.devices(T)
      .catch((x: unknown) => x);
    expect((slow as Error).message).toBe(SLOW_LINE);
    const bad = await rig(() => ({ status: 200 }))
      .spotify.account(T)
      .catch((x: unknown) => x);
    expect(bad).toBeInstanceOf(UnreadableError);
    for (const e of [down, slow, bad]) expect(looksRaw((e as Error).message)).toBe(false);
  });
});

describe('MU-5 a cover plays', () => {
  const album = { albumUri: 'spotify:album:a', firstTrackUri: 'spotify:track:t', firstTrackAt: 7 };

  test('MU-5 the play goes to the device by id with the first song by uri, then shuffle goes off', async () => {
    const { spotify, seen } = rig((s) =>
      path(s) === '/me/player/devices' ? { body: computer } : { status: 204 },
    );
    expect(await spotify.playAlbum(T, 'spotify:playlist:p', album, desk)).toBe('playing');
    expect(seen.map((s) => `${s.method} ${path(s)}`)).toEqual([
      'GET /me/player/devices',
      'PUT /me/player/play?device_id=dev-1',
      'PUT /me/player/shuffle?state=false&device_id=dev-1',
    ]);
    expect(JSON.parse(seen[1]!.body)).toEqual({
      context_uri: 'spotify:playlist:p',
      offset: { uri: 'spotify:track:t' },
    });
  });

  test('MU-5 a song Spotify will not start by uri is played by its place', async () => {
    let plays = 0;
    const { spotify, seen } = rig((s) => {
      if (path(s) === '/me/player/devices') return { body: computer };
      if (path(s).startsWith('/me/player/play'))
        return ++plays === 1
          ? { status: 400, body: { error: { message: 'Invalid offset' } } }
          : { status: 204 };
      return { status: 204 };
    });
    expect(await spotify.playAlbum(T, 'spotify:playlist:p', album, desk)).toBe('playing');
    const bodies = seen
      .filter((s) => path(s).startsWith('/me/player/play'))
      .map((s) => JSON.parse(s.body));
    expect(bodies[1]).toEqual({ context_uri: 'spotify:playlist:p', offset: { position: 7 } });
  });

  test('MU-5 a 5xx waits 0.9 s and looks: a play that landed counts', async () => {
    const { spotify, seen, slept } = rig((s) => {
      const p = path(s);
      if (p === '/me/player/devices') return { body: computer };
      if (p.startsWith('/me/player/play')) return { status: 502 };
      if (p === '/me/player/currently-playing')
        return {
          body: {
            is_playing: true,
            context: { uri: 'spotify:playlist:p' },
            item: { album: { uri: 'spotify:album:a', name: 'A', images: [] }, artists: [] },
          },
        };
      return { status: 204 };
    });
    expect(await spotify.playAlbum(T, 'spotify:playlist:p', album, desk)).toBe('playing');
    expect(slept).toEqual([900]);
    expect(seen.filter((s) => path(s).startsWith('/me/player/play'))).toHaveLength(1);
  });

  test('MU-5 a 5xx that did not land plays once more by place; a second 5xx is the plain line', async () => {
    const { spotify, seen } = rig((s) => {
      const p = path(s);
      if (p === '/me/player/devices') return { body: computer };
      if (p.startsWith('/me/player/play')) return { status: 503 };
      if (p === '/me/player/currently-playing') return { status: 204 };
      return { status: 204 };
    });
    const e = await spotify
      .playAlbum(T, 'spotify:playlist:p', album, desk)
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).status).toBe(502);
    expect((e as Error).message).toBe(SPOTIFY_REFUSED_LINE);
    expect(looksRaw((e as Error).message)).toBe(false);
    const plays = seen.filter((s) => path(s).startsWith('/me/player/play'));
    expect(plays).toHaveLength(2);
    expect(JSON.parse(plays[1]!.body).offset).toEqual({ position: 7 });
    expect(seen.some((s) => path(s).startsWith('/me/player/shuffle'))).toBe(false);
  });

  test('MU-5 with no device listed the play answers no-device and sends nothing', async () => {
    const { spotify, seen } = rig(() => ({ body: { devices: [] } }));
    expect(await spotify.playAlbum(T, 'spotify:playlist:p', album, desk)).toBe('no-device');
    expect(seen).toHaveLength(1);
  });

  test('MU-5 a 404 naming the device, a 403 naming Premium, and any other refusal', async () => {
    const answer = (status: number, body?: unknown) =>
      rig((s) =>
        path(s) === '/me/player/devices' ? { body: computer } : { status, body },
      ).spotify.playAlbum(T, 'spotify:playlist:p', { firstTrackUri: 't' }, desk);
    expect(await answer(404, { error: { reason: 'NO_ACTIVE_DEVICE' } })).toBe('no-device');
    expect(await answer(404, { error: { message: 'Track not found' } })).toBe('not-found');
    expect(await answer(403, { error: { reason: 'PREMIUM_REQUIRED' } })).toBe('not-premium');
    const e = await answer(403, { error: { message: 'Restricted' } }).catch((x: unknown) => x);
    expect((e as ApiError).status).toBe(403);
  });

  test('MU-5 the function budget: a 5xx gets the one look and no second play, inside 10 s', async () => {
    expect(FUNCTION_PLAY_TIMEOUT_MS).toBe(6000);
    expect(FUNCTION_TIMEOUT_MS).toBe(3000);
    expect(FUNCTION_PLAY_TIMEOUT_MS + 900 + FUNCTION_TIMEOUT_MS).toBeLessThan(10_000);
    const phoneRig = rig((s) => {
      const p = path(s);
      if (p === '/me/player/devices')
        return {
          body: { devices: [{ id: 'ph', name: 'iPhone', type: 'Smartphone', is_active: true }] },
        };
      if (p.startsWith('/me/player/play')) return { status: 502 };
      return { status: 204 };
    });
    const e2 = await phoneRig.spotify
      .playAlbum(T, 'spotify:playlist:p', album, { kind: 'phone' as const }, 900, false)
      .catch((x: unknown) => x);
    expect((e2 as ApiError).status).toBe(502);
    expect(phoneRig.seen.map((s) => `${s.method} ${path(s).split('?')[0]}`)).toEqual([
      'GET /me/player/devices',
      'PUT /me/player/play',
      'GET /me/player/currently-playing',
    ]);
    expect(phoneRig.slept).toEqual([900]);
  });

  test("MU-5 the function's play is one clock: the refresh, the devices, the play, the wait and the look all end by 9 s", async () => {
    expect(FUNCTION_PLAY_DEADLINE_MS).toBe(9000);
    // Every answer comes as late as its call allows: the worst case, which summed past 10 s before.
    const clock = { now: 0 };
    const waits: number[] = [];
    const slept: number[] = [];
    const seen: string[] = [];
    let cut = 0;
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input).replace('https://api.spotify.com/v1', '');
      seen.push(`${(init?.method ?? 'GET').toUpperCase()} ${url.split('?')[0]}`);
      clock.now += cut;
      const body = url.endsWith('/api/token')
        ? { access_token: 'a2', expires_in: 3600 }
        : url === '/me/player/devices'
          ? { devices: [{ id: 'ph', name: 'iPhone', type: 'Smartphone', is_active: true }] }
          : undefined;
      const status = url.startsWith('/me/player/play') ? 502 : body ? 200 : 204;
      return new Response(body ? JSON.stringify(body) : null, { status });
    }) as typeof fetch;
    const spotify = createSpotify({
      fetchImpl,
      now: () => clock.now,
      timeoutMs: FUNCTION_TIMEOUT_MS,
      playTimeoutMs: FUNCTION_PLAY_TIMEOUT_MS,
      sleep: async (ms) => {
        slept.push(ms);
        clock.now += ms;
      },
      timeout: (ms) => {
        waits.push(ms);
        cut = ms;
        return new AbortController().signal;
      },
    });
    const play = spotify.within(clock.now + FUNCTION_PLAY_DEADLINE_MS);
    const t = await play.fresh({ ...T, expiresAt: 0 }, async () => undefined);
    const e = await play
      .playAlbum(t, 'spotify:playlist:p', album, { kind: 'phone' as const }, 900, false)
      .catch((x: unknown) => x);
    expect((e as ApiError).status).toBe(502);
    // 3 + 3 + 3: the play's 6 s is cut to the 3 s left; the 0.9 s wait to none; the look is not sent.
    expect(waits).toEqual([3000, 3000, 3000]);
    expect(slept).toEqual([0]);
    expect(seen).toEqual([
      'POST https://accounts.spotify.com/api/token',
      'GET /me/player/devices',
      'PUT /me/player/play',
    ]);
    expect(clock.now).toBeLessThanOrEqual(FUNCTION_PLAY_DEADLINE_MS);
    // Past the deadline a call is not sent: it is the slow line, in plain words.
    const late = await play.devices(t).catch((x: unknown) => x);
    expect(late).toBeInstanceOf(OfflineError);
    expect((late as Error).message).toBe(SLOW_LINE);
    // The side itself keeps its own waits (the desk has no deadline), and one refresh at a time.
    waits.length = 0;
    cut = 0;
    await spotify.devices(t);
    expect(waits).toEqual([FUNCTION_TIMEOUT_MS]);
    const save = async () => undefined;
    const before = seen.length;
    await Promise.all([
      spotify.fresh({ ...T, expiresAt: 0 }, save),
      spotify.within(clock.now + 9000).fresh({ ...T, expiresAt: 0 }, save),
    ]);
    expect(seen.length - before).toBe(1);
  });
});
