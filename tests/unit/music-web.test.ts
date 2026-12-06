import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { OPENING_SPOTIFY_PHONE, OPEN_SPOTIFY_PHONE } from '../../src/shared/domain/music/lines';
import type { PlaylistWire, ShelfAlbumWire } from '../../src/shared/ipcMusic';

/** The renderer's bridge, answered by each test: the state calls the channels through it. */
const invoke = vi.fn();

interface Kept {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
interface Pending {
  verifier: string;
  state: string;
  redirect: string;
  back: string;
  at: number;
}
/**
 * What these rows call of `src/web/music.ts`. It is imported by a path held
 * in a variable so the node typecheck, which has no DOM, does not compile the
 * page module; the web typecheck holds its types.
 */
interface MusicWeb {
  PENDING_KEY: string;
  WAKE_MS: number;
  page: {
    session: () => Kept | null;
    local: () => Kept | null;
    href: () => string;
    origin: () => string;
    hash: () => string;
    replace: (url: string) => void;
    go: (href: string) => void;
    visible: () => boolean;
    now: () => number;
    later: (fn: () => void, ms: number) => void;
  };
  startConnect(): Promise<void>;
  takeReturn(): { code?: string; state?: string; error?: string } | null;
  finishReturn(ret: { code?: string; state?: string; error?: string }): Promise<string>;
  cameBackEmpty(): 'empty' | 'elsewhere' | null;
  wakeSpotify(playlist: PlaylistWire, album: ShelfAlbumWire): void;
  playWaiting(): Promise<void>;
  isWaiting(): boolean;
}
interface StateApi {
  music(): { outcome: string | null; playNote: string | null; asked: string | null };
  setMusic(next: Record<string, unknown>): void;
}
const MUSIC_MODULE = '../../src/web/music';
const STATE_MODULE = '../../src/renderer/src/workspace/music/state';
let web: MusicWeb;
let state: StateApi;

function memory(): Kept & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

let session = memory();
let local = memory();
let now = 1_000_000;
const replace = vi.fn();
const go = vi.fn();
/** The wake's three-minute timers, run by hand. */
let timers: { fn: () => void; ms: number }[] = [];

beforeAll(async () => {
  (globalThis as Record<string, unknown>).window = {
    api: { invoke: (c: string, r: unknown) => invoke(c, r), on: () => () => undefined },
  };
  web = (await import(/* @vite-ignore */ MUSIC_MODULE)) as MusicWeb;
  state = (await import(/* @vite-ignore */ STATE_MODULE)) as StateApi;
});

beforeEach(() => {
  session = memory();
  local = memory();
  now = 1_000_000;
  Object.assign(web.page, {
    session: () => session,
    local: () => local,
    origin: () => 'https://nc.example',
    hash: () => '#/outline',
    replace,
    go,
    visible: () => true,
    now: () => now,
    later: (fn: () => void, ms: number) => void timers.push({ fn, ms }),
  });
  state.setMusic({ outcome: null, playNote: null, asked: null, connectNote: null });
  // Whatever else the state asks (a reload after a return) answers nothing much.
  invoke.mockImplementation(async (channel: string) => {
    if (channel === 'music.status')
      return { connected: false, name: null, redirect: null, reading: { line: null, note: null } };
    if (channel === 'music.playlists') return { playlists: [] };
    if (channel === 'music.heardList') return { heard: [] };
    throw new Error(`unexpected ${channel}`);
  });
});

afterEach(() => {
  invoke.mockReset();
  replace.mockReset();
  go.mockReset();
  timers = [];
});

const pending = (over: Partial<Pending> = {}): Pending => ({
  verifier: 'v'.repeat(86),
  state: 'st-1',
  redirect: 'https://nc.example/',
  back: '#/world',
  at: now,
  ...over,
});
const keep = (p: Pending, where: Kept[] = [session, local]) => {
  for (const s of where) s.setItem(web.PENDING_KEY, JSON.stringify(p));
};
const answer = (channel: string, result: unknown) => {
  const before = invoke.getMockImplementation();
  invoke.mockImplementation(async (c: string, r: unknown) =>
    c === channel ? (typeof result === 'function' ? result(r) : result) : before?.(c, r),
  );
};

const PLAYLIST: PlaylistWire = {
  id: 'p-walk',
  name: 'walking',
  uri: 'spotify:playlist:p-walk',
  order: 0,
  chosen: true,
  snapshotId: 's1',
  readAt: null,
  coverUrl: null,
};
const ALBUM: ShelfAlbumWire = {
  albumUri: 'spotify:album:a1',
  album: 'Album one',
  artist: 'Someone',
  order: 0,
  firstTrackUri: 'spotify:track:t1',
  firstTrackAt: 0,
  hasCover: true,
};

describe('MU-1 the phone signs in by leaving for Spotify', () => {
  test('MU-1 Connect keeps the verifier and a random state in both storages and leaves for the authorize page', async () => {
    await web.startConnect();
    const kept = JSON.parse(session.getItem(web.PENDING_KEY) ?? 'null') as Pending;
    expect(local.getItem(web.PENDING_KEY)).toBe(session.getItem(web.PENDING_KEY));
    expect(kept.redirect).toBe('https://nc.example/');
    expect(kept.back).toBe('#/outline');
    expect(kept.verifier).toMatch(/^[A-Za-z0-9_-]{86}$/);
    expect(go).toHaveBeenCalledTimes(1);
    const url = new URL(go.mock.calls[0]?.[0] as string);
    expect(url.origin + url.pathname).toBe('https://accounts.spotify.com/authorize');
    expect(url.searchParams.get('state')).toBe(kept.state);
    expect(url.searchParams.get('redirect_uri')).toBe('https://nc.example/');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  });

  test('MU-1 takeReturn reads the code and cleans the address at once, back to where Connect was tapped', async () => {
    keep(pending({ back: '#/world/s/year' }));
    web.page.href = () => 'https://nc.example/?code=c-1&state=st-1#/people';
    expect(web.takeReturn()).toEqual({ code: 'c-1', state: 'st-1', error: undefined });
    expect(replace).toHaveBeenCalledWith('/#/world/s/year');
    // Held until finished: no empty return is noticed meanwhile.
    now += 10_000;
    expect(web.cameBackEmpty()).toBeNull();
    answer('music.finish', { outcome: 'connected', name: 'Tommy' });
    expect(await web.finishReturn({ code: 'c-1', state: 'st-1' })).toBe('connected');
  });

  test('MU-1 takeReturn leaves an address with a code of its own alone when no sign-in is under way', () => {
    web.page.href = () => 'https://nc.example/?code=not-spotify#/people';
    expect(web.takeReturn()).toBeNull();
    expect(replace).not.toHaveBeenCalled();
    web.page.href = () => 'https://nc.example/?error=other#/people';
    expect(web.takeReturn()).toBeNull();
  });

  test('MU-1 takeReturn reads a refusal; with no code and no error it is null and the address stays', () => {
    keep(pending());
    web.page.href = () => 'https://nc.example/?error=access_denied&state=st-1';
    expect(web.takeReturn()).toEqual({ code: undefined, state: 'st-1', error: 'access_denied' });
    expect(replace).toHaveBeenCalledWith('/#/world');
    replace.mockReset();
    web.page.href = () => 'https://nc.example/?state=st-1#/people';
    expect(web.takeReturn()).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  test('MU-1 finishReturn trades the code through music.finish and says how it came out', async () => {
    keep(pending());
    const sent = vi.fn();
    answer('music.finish', (r: unknown) => {
      sent(r);
      return { outcome: 'connected', name: 'Tommy' };
    });
    expect(await web.finishReturn({ code: 'c-1', state: 'st-1' })).toBe('connected');
    expect(sent).toHaveBeenCalledWith({
      code: 'c-1',
      state: 'st-1',
      verifier: 'v'.repeat(86),
      redirect: 'https://nc.example/',
      expectedState: 'st-1',
    });
    expect(state.music().outcome).toBe('connected');
    expect(session.getItem(web.PENDING_KEY)).toBeNull();
    expect(local.getItem(web.PENDING_KEY)).toBeNull();

    // A refusal on Spotify's page: no code is sent, the function says declined.
    keep(pending());
    answer('music.finish', (r: unknown) => {
      sent(r);
      return { outcome: 'declined', name: null };
    });
    expect(await web.finishReturn({ error: 'access_denied', state: 'st-1' })).toBe('declined');
    expect(sent).toHaveBeenLastCalledWith(expect.objectContaining({ code: '' }));
    expect(state.music().outcome).toBe('declined');

    // A wrong state: the function refuses it.
    keep(pending());
    answer('music.finish', { outcome: 'refused', name: null });
    expect(await web.finishReturn({ code: 'c-1', state: 'forged' })).toBe('refused');
    expect(state.music().outcome).toBe('refused');

    // No pending sign-in: refused here, nothing sent.
    sent.mockReset();
    expect(await web.finishReturn({ code: 'c-1', state: 'st-1' })).toBe('refused');
    expect(sent).not.toHaveBeenCalled();

    // The function did not answer: refused.
    keep(pending());
    answer('music.finish', () => {
      throw new Error('no connection');
    });
    state.setMusic({ outcome: null });
    expect(await web.finishReturn({ code: 'c-1', state: 'st-1' })).toBe('refused');
    expect(state.music().outcome).toBe('refused');
  });

  test('MU-1 cameBackEmpty: a pending sign-in older than 1.5 s with no code came back empty', () => {
    keep(pending({ at: now - 1000 }));
    expect(web.cameBackEmpty()).toBeNull();
    expect(local.getItem(web.PENDING_KEY)).not.toBeNull();
    now += 600;
    expect(web.cameBackEmpty()).toBe('empty');
    expect(session.getItem(web.PENDING_KEY)).toBeNull();
    expect(local.getItem(web.PENDING_KEY)).toBeNull();
    // Only this view's copy left: another web view took the code and cleared the shared one.
    keep(pending({ at: now - 2000 }), [session]);
    expect(web.cameBackEmpty()).toBe('elsewhere');
    expect(web.cameBackEmpty()).toBeNull();
  });
});

describe('MU-5 the wake on the phone', () => {
  test('MU-5 no device: Spotify is opened by its link, the line says so, and coming back plays the tap once', async () => {
    const plays = vi.fn();
    answer('music.play', () => {
      plays();
      return { result: 'playing', note: null };
    });
    state.setMusic({ asked: ALBUM.albumUri });
    web.wakeSpotify(PLAYLIST, ALBUM);
    expect(go).toHaveBeenCalledWith('spotify:playlist:p-walk');
    expect(state.music().playNote).toBe(OPENING_SPOTIFY_PHONE);
    // Hidden: nothing plays.
    web.page.visible = () => false;
    await web.playWaiting();
    expect(plays).not.toHaveBeenCalled();
    web.page.visible = () => true;
    now += 60_000;
    await web.playWaiting();
    expect(plays).toHaveBeenCalledTimes(1);
    expect(web.isWaiting()).toBe(false);
    await web.playWaiting();
    expect(plays).toHaveBeenCalledTimes(1);
  });

  test('MU-5 past three minutes the tap is let go; a Spotify still asleep on coming back says so', async () => {
    const plays = vi.fn();
    answer('music.play', () => {
      plays();
      return { result: 'no-device', note: null };
    });
    state.setMusic({ asked: ALBUM.albumUri });
    web.wakeSpotify(PLAYLIST, ALBUM);
    now += web.WAKE_MS + 1;
    await web.playWaiting();
    expect(plays).not.toHaveBeenCalled();
    expect(state.music().asked).toBeNull();
    expect(state.music().playNote).toBe(OPEN_SPOTIFY_PHONE);

    state.setMusic({ asked: ALBUM.albumUri, playNote: null });
    web.wakeSpotify(PLAYLIST, ALBUM);
    now += web.WAKE_MS - 1;
    await web.playWaiting();
    expect(plays).toHaveBeenCalledTimes(1);
    expect(state.music().asked).toBeNull();
    expect(state.music().playNote).toBe(OPEN_SPOTIFY_PHONE);
  });

  test('MU-5 two comings back at once play the waiting tap once', async () => {
    const plays = vi.fn();
    answer('music.play', () => {
      plays();
      return { result: 'playing', note: null };
    });
    state.setMusic({ asked: ALBUM.albumUri });
    web.wakeSpotify(PLAYLIST, ALBUM);
    await Promise.all([web.playWaiting(), web.playWaiting()]);
    expect(plays).toHaveBeenCalledTimes(1);
  });

  test('MU-5 a tap made since, or one that already plays, lets the waiting tap go', async () => {
    const plays = vi.fn();
    answer('music.play', () => {
      plays();
      return { result: 'playing', note: null };
    });
    state.setMusic({ asked: ALBUM.albumUri });
    web.wakeSpotify(PLAYLIST, ALBUM);
    state.setMusic({ asked: 'spotify:album:other' });
    await web.playWaiting();
    expect(plays).not.toHaveBeenCalled();
    expect(web.isWaiting()).toBe(false);
    state.setMusic({ asked: ALBUM.albumUri });
    web.wakeSpotify(PLAYLIST, ALBUM);
    state.setMusic({ asked: null });
    await web.playWaiting();
    expect(plays).not.toHaveBeenCalled();
  });

  test('MU-5 a page that never left lets the tap go after three minutes, and only that tap', () => {
    state.setMusic({ asked: ALBUM.albumUri });
    web.wakeSpotify(PLAYLIST, ALBUM);
    expect(timers.map((t) => t.ms)).toEqual([web.WAKE_MS]);
    const first = timers[0];
    // A second tap woke Spotify again: the first timer leaves it be.
    web.wakeSpotify(PLAYLIST, ALBUM);
    first?.fn();
    expect(web.isWaiting()).toBe(true);
    expect(state.music().playNote).toBe(OPENING_SPOTIFY_PHONE);
    timers[1]?.fn();
    expect(web.isWaiting()).toBe(false);
    expect(state.music().asked).toBeNull();
    expect(state.music().playNote).toBe(OPEN_SPOTIFY_PHONE);
  });
});
