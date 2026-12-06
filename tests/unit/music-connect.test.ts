import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { webcrypto } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import {
  loopbackWaiting,
  startLoopbackConnect,
  stopLoopback,
  withTokens,
} from '../../src/main/music/connect';
import { FakeSpotifyServer } from '../../src/main/music/fake';
import { playNote, playShelfAlbum } from '../../src/main/music/play';
import { ApiError, createSpotify } from '../../src/main/music/spotify';
import { MemoryMusicStore } from '../../src/main/music/store';
import { FakeSpotify } from '../../src/shared/ipcMusic';
import { OPEN_SPOTIFY_MAC, portInUseLine } from '../../src/shared/domain/music/lines';

/** A61 (MU-1, MU-5): the loopback sign-in, the token upkeep and the Mac's wake, with no Spotify. */

const spec = () => FakeSpotify.parse({ account: { id: 'tommy', name: 'Tommy' } });

function rig(delayMs = 0) {
  const fake = new FakeSpotifyServer(spec());
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    return fake.fetch(input, init);
  }) as typeof fetch;
  const store = new MemoryMusicStore();
  const events: [string, unknown][] = [];
  const broadcast = ((e: string, p: unknown) => void events.push([e, p])) as never;
  const spotify = createSpotify({ fetchImpl });
  return { fake, store, events, broadcast, spotify };
}

function deps(r: ReturnType<typeof rig>, over: Record<string, unknown> = {}) {
  return {
    store: r.store,
    spotify: r.spotify,
    broadcast: r.broadcast,
    now: () => 5,
    port: 0,
    openExternal: async () => undefined,
    subtle: webcrypto.subtle,
    random: (b: Uint8Array) => webcrypto.getRandomValues(b),
    ...over,
  };
}

/** The return address and state the sign-in page was asked to send back to. */
const returnOf = (authorize: string) => {
  const u = new URL(authorize);
  return { redirect: u.searchParams.get('redirect_uri')!, state: u.searchParams.get('state')! };
};

afterEach(() => stopLoopback());

describe('MU-1 the loopback sign-in', () => {
  test('MU-1 a return that lands before openExternal resolves is never followed by a no-return', async () => {
    const r = rig();
    const started = await startLoopbackConnect(
      deps(r, {
        waitMs: 40,
        openExternal: async (url: string) => {
          const { redirect, state } = returnOf(url);
          const res = await fetch(`${redirect}?code=c&state=${state}`);
          expect(await res.text()).toContain('Connected. You can close this tab.');
        },
      }),
    );
    expect(started).toEqual({ ok: true, message: null });
    await new Promise((res) => setTimeout(res, 120));
    expect(r.events).toEqual([
      ['music.changed', { connected: true, name: 'Tommy', outcome: 'connected' }],
    ]);
    expect(await r.store.account()).toMatchObject({ id: 'tommy', name: 'Tommy' });
  });

  test('MU-1 a port in use answers its plain line', async () => {
    const holder = createServer();
    await new Promise<void>((res) => holder.listen(0, '127.0.0.1', res));
    const port = (holder.address() as AddressInfo).port;
    try {
      const r = rig();
      expect(await startLoopbackConnect(deps(r, { port }))).toEqual({
        ok: false,
        message: portInUseLine(port),
      });
      expect(loopbackWaiting()).toBeNull();
    } finally {
      holder.close();
    }
  });

  test('MU-1 five minutes with no return close the server and say no-return', async () => {
    const r = rig();
    let authorize = '';
    await startLoopbackConnect(
      deps(r, { waitMs: 30, openExternal: async (u: string) => void (authorize = u) }),
    );
    expect(loopbackWaiting()).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/spotify$/);
    await new Promise((res) => setTimeout(res, 100));
    expect(loopbackWaiting()).toBeNull();
    expect(r.events).toEqual([
      ['music.changed', { connected: false, name: null, outcome: 'no-return' }],
    ]);
    await expect(fetch(returnOf(authorize).redirect)).rejects.toThrow();
  });

  test('MU-1 a non-GET and another path are refused, and a second return is answered 404', async () => {
    const r = rig(60);
    let authorize = '';
    await startLoopbackConnect(
      deps(r, { openExternal: async (u: string) => void (authorize = u) }),
    );
    const { redirect, state } = returnOf(authorize);
    expect((await fetch(`${redirect}?code=c&state=${state}`, { method: 'POST' })).status).toBe(404);
    expect((await fetch(redirect.replace('/spotify', '/favicon.ico'))).status).toBe(404);
    const [first, second] = await Promise.all([
      fetch(`${redirect}?code=c&state=${state}`),
      new Promise<Response>((res) =>
        setTimeout(() => res(fetch(`${redirect}?code=c&state=${state}`)), 15),
      ),
    ]);
    expect(first.status).toBe(200);
    expect(second.status).toBe(404);
    expect(r.events).toEqual([
      ['music.changed', { connected: true, name: 'Tommy', outcome: 'connected' }],
    ]);
  });
});

describe('MU-1 the token upkeep', () => {
  const acct = (expiresAt: number) => ({
    id: 'tommy',
    name: 'Tommy',
    tokens: { accessToken: 'a-old', refreshToken: 'r-old', expiresAt },
    connectedAt: 1,
  });

  test('MU-1 a 401 refreshes once, forced, and the call runs again with the new token', async () => {
    const r = rig();
    await r.store.saveAccount(acct(Number.MAX_SAFE_INTEGER));
    const used: string[] = [];
    const out = await withTokens(r, async (t) => {
      used.push(t.accessToken);
      if (used.length === 1) throw new ApiError(401);
      return 'done';
    });
    expect(out).toBe('done');
    expect(used).toEqual(['a-old', 'fake-access-1']);
    expect((await r.store.account())?.tokens.refreshToken).toBe('fake-refresh-1');
  });

  test('MU-1 a refresh never recreates an account the other side removed meanwhile', async () => {
    // The other side disconnects while this side's refresh is out.
    const other = rig();
    await other.store.saveAccount(acct(0));
    const removing = createSpotify({
      fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
        await other.store.saveAccount(null);
        return other.fake.fetch(input, init);
      }) as typeof fetch,
    });
    await withTokens({ ...other, spotify: removing }, async () => null);
    expect(await other.store.account()).toBeNull();
  });
});

describe('MU-5 the Mac wakes Spotify', () => {
  test('MU-5 a wake with no device after twelve seconds answers no-device and the Mac line', async () => {
    const r = rig();
    await r.store.saveAccount({
      id: 'tommy',
      name: 'Tommy',
      tokens: { accessToken: 'a', refreshToken: 'r', expiresAt: Number.MAX_SAFE_INTEGER },
      connectedAt: 1,
    });
    await r.store.savePlaylists([
      {
        id: 'p1',
        name: 'walking',
        uri: 'spotify:playlist:p1',
        order: 0,
        chosen: true,
        snapshotId: 's',
        readAt: null,
        coverUrl: null,
      },
    ]);
    await r.store.saveShelf(
      'p1',
      [{ playlistId: 'p1', albumUri: 'al', order: 0, firstTrackUri: 't', firstTrackAt: 0 }],
      [{ albumUri: 'al', album: 'A', artist: 'X', coverUrl: null }],
    );
    const clock = { now: 0 };
    const opened: string[] = [];
    const slept: number[] = [];
    const result = await playShelfAlbum(
      {
        store: r.store,
        spotify: r.spotify,
        broadcast: r.broadcast,
        target: { kind: 'desk', hostName: 'Mac' },
        wake: async (url) => void opened.push(url),
        sleep: async (ms) => {
          slept.push(ms);
          clock.now += ms;
        },
        now: () => clock.now,
      },
      'p1',
      'al',
    );
    expect(result).toBe('no-device');
    expect(playNote(result, true)).toBe(OPEN_SPOTIFY_MAC);
    expect(opened).toEqual(['spotify:playlist:p1']);
    expect(slept).toEqual(Array(8).fill(1500));
    expect(clock.now).toBe(12_000);
    expect(r.events).toEqual([['music.waking', { playlistId: 'p1', albumUri: 'al' }]]);
  });
});
