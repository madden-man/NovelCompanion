import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { MUSIC_SEAM } from '../../src/main/music/connect';
import type { MusicSeam } from '../../src/main/music/connect';
import { MUSIC_COLLECTIONS } from '../../src/main/music/store';
import type { FakeSpotifyInput } from '../../src/shared/ipcMusic';
import { connectTo, fileDb, invokeVia, launch } from './helpers';

/**
 * A61 (MU-1, MU-2, MU-3, MU-5, MU-10): the built app, hidden, against the
 * fake Spotify `test.music` sets. The loopback sign-in is played from the
 * test through the seam on `globalThis` in main; no screen exists yet, so
 * every row reads through `invokeVia`.
 */
let app: ElectronApplication;
let page: Page;

test.describe.configure({ mode: 'serial' });

const songs = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({
    uri: `spotify:track:${prefix}${i}`,
    albumUri: `spotify:album:${prefix}${Math.floor(i / 2)}`,
    album: `Album ${prefix}${Math.floor(i / 2)}`,
    artist: 'Someone',
    imageUrl: `https://i.scdn.co/image/${prefix}${Math.floor(i / 2)}`,
  }));

const FAKE: FakeSpotifyInput = {
  account: { id: 'tommy', name: 'Tommy' },
  playlists: [{ id: 'mine-1', name: 'walking', snapshotId: 's1' }],
  items: { 'mine-1': songs('w', 6) },
  devices: [{ id: 'mac-1', name: 'Some Mac', type: 'Computer' }],
  play: 'playing',
};

const seam = () =>
  app.evaluate(
    (_electron, name) => (globalThis as Record<string, unknown>)[name] as MusicSeam | undefined,
    MUSIC_SEAM,
  );

const changes = () =>
  page.evaluate(() => (window as unknown as { __music: unknown[] }).__music.splice(0));

/** Spotify's part: send the browser back to the loopback with this state. */
async function signIn(state?: string): Promise<string> {
  const invoke = invokeVia(page);
  expect(await invoke('music.connect', {})).toEqual({ ok: true, message: null });
  const s = (await seam())!;
  expect(s.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/spotify$/);
  const res = await fetch(`${s.url}?code=fake-code&state=${state ?? s.state}`);
  return res.text();
}

test.beforeAll(async () => {
  ({ app, page } = await launch(fileDb()));
  await page.waitForFunction(() => !!window.api);
  await page.evaluate(() => {
    const w = window as unknown as { __music: unknown[] };
    w.__music = [];
    window.api.on('music.changed', (p) => w.__music.push(p));
  });
  await invokeVia(page)('test.music', { spotify: FAKE });
});

test.afterAll(async () => {
  await app?.close();
});

test('MU-1 the loopback return connects the Mac and Settings reads Connected as', async () => {
  const invoke = invokeVia(page);
  expect(await invoke('music.status', {})).toMatchObject({
    connected: false,
    name: null,
    redirect: 'http://127.0.0.1:8471/spotify',
  });
  const words = await signIn();
  expect(words).toContain('<p>Connected. You can close this tab.</p>');
  expect(words).not.toMatch(/<script/i);
  const s = (await seam())!;
  const authorize = new URL(s.opened[0]!);
  expect(authorize.origin + authorize.pathname).toBe('https://accounts.spotify.com/authorize');
  expect(authorize.searchParams.get('client_id')).toBe('a4ee189148b042dc8bfda38b9aed4cd2');
  expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
  // The server closed with the one return.
  expect(s.url).toBeNull();
  expect(await invoke('music.status', {})).toMatchObject({ connected: true, name: 'Tommy' });
  await expect.poll(changes).toEqual([{ connected: true, name: 'Tommy', outcome: 'connected' }]);
  // A second Connect while none waits starts again; one while one waits is refused in plain words.
  expect(await invoke('music.connect', {})).toEqual({ ok: true, message: null });
  expect(await invoke('music.connect', {})).toEqual({
    ok: false,
    message: 'A sign-in is already under way',
  });
  const waiting = (await seam())!;
  await fetch(`${waiting.url}?error=access_denied&state=${waiting.state}`);
  await expect.poll(changes).toEqual([{ connected: true, name: 'Tommy', outcome: 'declined' }]);
});

test('MU-1 Disconnect removes the account', async () => {
  const invoke = invokeVia(page);
  expect(await invoke('music.disconnect', {})).toEqual({});
  expect(await invoke('music.status', {})).toMatchObject({ connected: false, name: null });
  await expect.poll(changes).toEqual([{ connected: false, name: null, outcome: 'disconnected' }]);
  const db = await connectTo(fileDb());
  try {
    expect(await db.db.collection(MUSIC_COLLECTIONS.account).countDocuments()).toBe(0);
  } finally {
    await db.close();
  }
});

test('MU-1 a return with the wrong state is refused and nothing is kept', async () => {
  const invoke = invokeVia(page);
  const words = await signIn('not-the-state');
  expect(words).toContain('Not connected: Spotify refused the sign-in.');
  expect(await invoke('music.status', {})).toMatchObject({ connected: false });
  await expect.poll(changes).toEqual([{ connected: false, name: null, outcome: 'refused' }]);
  const db = await connectTo(fileDb());
  try {
    expect(await db.db.collection(MUSIC_COLLECTIONS.account).countDocuments()).toBe(0);
  } finally {
    await db.close();
  }
});

test('MU-2 music.choose ticks and reads a playlist; music.shelf lists its albums in first-song order; music.cover answers a data url', async () => {
  const invoke = invokeVia(page);
  expect(await signIn()).toContain('Connected.');
  expect(await invoke('music.read', {})).toEqual({ started: true, note: null });
  await expect
    .poll(async () => (await invoke('music.playlists', {})).playlists.map((p) => p.id))
    .toEqual(['mine-1']);
  await expect.poll(async () => (await invoke('music.status', {})).reading.line).toBeNull();
  expect((await invoke('music.shelf', { playlistId: 'mine-1' })).albums).toEqual([]);
  const { playlists } = await invoke('music.choose', { id: 'mine-1', chosen: true });
  expect(playlists[0]).toMatchObject({ id: 'mine-1', chosen: true });
  await expect
    .poll(async () => (await invoke('music.shelf', { playlistId: 'mine-1' })).albums.length)
    .toBe(3);
  const { albums } = await invoke('music.shelf', { playlistId: 'mine-1' });
  expect(albums.map((a) => [a.albumUri, a.order, a.firstTrackAt])).toEqual([
    ['spotify:album:w0', 0, 0],
    ['spotify:album:w1', 1, 2],
    ['spotify:album:w2', 2, 4],
  ]);
  // The first covers were fetched with the read and kept on this Mac.
  await expect
    .poll(async () =>
      (await invoke('music.shelf', { playlistId: 'mine-1' })).albums.every((a) => a.hasCover),
    )
    .toBe(true);
  const { dataUrl } = await invoke('music.cover', { albumUri: 'spotify:album:w1' });
  expect(dataUrl).toMatch(/^data:image\/png;base64,/);
  await expect
    .poll(async () => (await invoke('music.playlists', {})).playlists[0]!.snapshotId)
    .toBe('s1');
});

test('MU-5 music.play plays by uri, and with no device wakes Spotify through the seam and plays once a device appears', async () => {
  const invoke = invokeVia(page);
  expect(
    await invoke('music.play', { playlistId: 'mine-1', albumUri: 'spotify:album:w1' }),
  ).toEqual({
    result: 'playing',
    note: null,
  });
  expect(await invoke('music.now', {})).toEqual({
    playing: {
      albumUri: 'spotify:album:w1',
      album: 'Album w1',
      artist: 'Someone',
      coverUrl: 'https://i.scdn.co/image/w1',
      isPlaying: true,
      playlistId: 'mine-1',
    },
  });
  await invoke('test.music', { spotify: { ...FAKE, devices: [], playAfterWake: true } });
  const waking = page.evaluate(
    () =>
      new Promise((resolve) => {
        const off = window.api.on('music.waking', (p) => {
          off();
          resolve(p);
        });
      }),
  );
  expect(
    await invoke('music.play', { playlistId: 'mine-1', albumUri: 'spotify:album:w2' }),
  ).toEqual({
    result: 'playing',
    note: null,
  });
  expect(await waking).toEqual({ playlistId: 'mine-1', albumUri: 'spotify:album:w2' });
  expect((await seam())!.opened).toEqual(['spotify:playlist:mine-1']);
  await invoke('test.music', { spotify: { ...FAKE, play: 'not-premium' } });
  expect(
    await invoke('music.play', { playlistId: 'mine-1', albumUri: 'spotify:album:w0' }),
  ).toEqual({
    result: 'not-premium',
    note: 'Playing from here needs Spotify Premium',
  });
  await invoke('test.music', { spotify: { ...FAKE, play: 'gateway' } });
  expect(
    await invoke('music.play', { playlistId: 'mine-1', albumUri: 'spotify:album:w0' }),
  ).toEqual({
    result: 'refused',
    note: 'Spotify did not play it (502)',
  });
});
