import { describe, expect, test } from 'vitest';
import { Covers } from '../../src/main/music/covers';
import { FakeSpotifyServer } from '../../src/main/music/fake';
import { MusicReader } from '../../src/main/music/reads';
import { OfflineError, createSpotify } from '../../src/main/music/spotify';
import { MemoryMusicStore } from '../../src/main/music/store';
import { FakeSpotify } from '../../src/shared/ipcMusic';
import type { FakeSpotifyInput } from '../../src/shared/ipcMusic';
import { POEMS_ID } from '../../src/shared/domain/music/spotify';
import { handOverLine, pauseLine } from '../../src/shared/domain/music/lines';

/** A61 (MU-2, MU-3): FlowState's guards for reading playlists, on the memory store and the fake. */

const MASTER = '1QDPVDJSXB9bIrfRg0V36q';
const STAGING = '7p9SkKTAcwlS8y5Gw8mv2w';

const songs = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({
    uri: `spotify:track:${prefix}${i}`,
    albumUri: `spotify:album:${prefix}${Math.floor(i / 2)}`,
    album: `Album ${prefix}${Math.floor(i / 2)}`,
    artist: 'Someone',
    imageUrl: `https://i.scdn.co/image/${prefix}${Math.floor(i / 2)}`,
  }));

async function setup(spec: Omit<FakeSpotifyInput, 'account'>, refuse: Record<string, number> = {}) {
  const fake = new FakeSpotifyServer(
    FakeSpotify.parse({ account: { id: 'tommy', name: 'Tommy' }, ...spec }),
    refuse,
  );
  const store = new MemoryMusicStore();
  await store.saveAccount({
    id: 'tommy',
    name: 'Tommy',
    tokens: { accessToken: 'a', refreshToken: 'r', expiresAt: Number.MAX_SAFE_INTEGER },
    connectedAt: 0,
  });
  const events: { event: string; payload: unknown }[] = [];
  const broadcast = ((event: string, payload: unknown) =>
    void events.push({ event, payload })) as never;
  const spotify = createSpotify({ fetchImpl: fake.fetch });
  const covers = new Covers({ dir: null, fetchCover: (url) => spotify.fetchCover(url) });
  const clock = { now: 1_000_000 };
  const reader = new MusicReader({
    store: async () => store,
    spotify,
    broadcast,
    covers,
    now: () => clock.now,
  });
  const readAll = async (once?: boolean) => {
    const r = reader.read({ once });
    await reader.idle();
    return r;
  };
  const itemReads = (id: string) =>
    fake.calls.filter((c) => c === `GET /playlists/${id}/items`).length;
  return { fake, store, events, reader, clock, readAll, itemReads, spotify };
}

const playlist = (id: string, name: string, snapshotId = 's1') => ({ id, name, snapshotId });

describe('MU-2 the named playlists and the list', () => {
  test('MU-2 the named playlists are ticked once, and an untick after that is kept', async () => {
    const r = await setup({
      playlists: [
        playlist(MASTER, 'master (ii)'),
        playlist('mine-1', 'walking'),
        playlist(POEMS_ID, 'For the Poems and the Prose; May They Dance Forever'),
      ],
      items: { [MASTER]: songs('m', 4), [POEMS_ID]: songs('p', 2), 'mine-1': songs('w', 2) },
    });
    await r.readAll();
    const chosen = async () =>
      Object.fromEntries((await r.store.playlists()).map((p) => [p.id, p.chosen]));
    expect(await chosen()).toEqual({ [MASTER]: true, 'mine-1': false, [POEMS_ID]: true });
    expect((await r.store.playlists()).map((p) => p.id)).toEqual([MASTER, 'mine-1', POEMS_ID]);
    expect((await r.store.ticked()).sort()).toEqual([MASTER, POEMS_ID].sort());
    await r.reader.choose(MASTER, false);
    await r.reader.idle();
    await r.readAll();
    expect(await chosen()).toEqual({ [MASTER]: false, 'mine-1': false, [POEMS_ID]: true });
  });

  test('MU-2 another account playlist is left out; a playlist gone from the list leaves unless it is chosen', async () => {
    const r = await setup({
      playlists: [
        playlist(MASTER, 'master (ii)'),
        playlist('gone-1', 'old'),
        { ...playlist('theirs', 'shared'), ownerId: 'someone-else' },
      ],
      items: { [MASTER]: songs('m', 2), 'gone-1': songs('g', 2) },
    });
    await r.readAll();
    expect((await r.store.playlists()).map((p) => p.id)).toEqual([MASTER, 'gone-1']);
    r.fake.spec.playlists = [];
    r.reader.reset();
    await r.readAll();
    expect((await r.store.playlists()).map((p) => p.id)).toEqual([MASTER]);
    expect((await r.store.shelf(MASTER)).length).toBe(1);
  });
});

describe('MU-2 the guards for big playlists', () => {
  test('MU-2 a playlist whose snapshot has not moved is not read again', async () => {
    const r = await setup({
      playlists: [playlist(MASTER, 'master (ii)')],
      items: { [MASTER]: songs('m', 120) },
    });
    await r.readAll();
    // 120 songs are three pages of 50.
    expect(r.itemReads(MASTER)).toBe(3);
    expect((await r.store.shelf(MASTER)).map((a) => a.order)).toEqual(
      Array.from({ length: 60 }, (_, i) => i),
    );
    expect((await r.store.playlists())[0]).toMatchObject({ snapshotId: 's1' });
    await r.readAll();
    expect(r.itemReads(MASTER)).toBe(3);
    r.fake.spec.playlists[0]!.snapshotId = 's2';
    await r.readAll();
    expect(r.itemReads(MASTER)).toBe(6);
    expect((await r.store.playlists())[0]).toMatchObject({ snapshotId: 's2' });
  });

  test('MU-2 one read at a time: a second Read again while one runs answers started false', async () => {
    const r = await setup({
      playlists: [playlist(MASTER, 'master (ii)')],
      items: { [MASTER]: songs('m', 2) },
    });
    expect(r.reader.read()).toEqual({ started: true, note: null });
    expect(r.reader.read()).toEqual({ started: false, note: null });
    await r.reader.idle();
    expect(r.fake.calls.filter((c) => c === 'GET /me/playlists')).toHaveLength(1);
    // `once` reads only the first time this launch.
    expect(r.reader.read({ once: true })).toEqual({ started: false, note: null });
  });

  test('MU-2 a 429 stops the rest and sets the pause; a click before it has passed only repeats the line', async () => {
    const r = await setup(
      {
        playlists: [playlist(MASTER, 'master (ii)'), playlist(STAGING, 'staging')],
        items: { [MASTER]: songs('m', 2), [STAGING]: songs('s', 2) },
      },
      { [MASTER]: 429 },
    );
    await r.readAll();
    expect(r.itemReads(MASTER)).toBe(1);
    expect(r.itemReads(STAGING)).toBe(0);
    expect(r.reader.reading.note).toBe('Spotify asks for a pause, about 4 minutes');
    const calls = r.fake.calls.length;
    r.clock.now += 60_000;
    expect(r.reader.read()).toEqual({ started: false, note: pauseLine(180) });
    expect(r.reader.reading.note).toBe('Spotify asks for a pause, about 3 minutes');
    expect(r.fake.calls.length).toBe(calls);
    r.clock.now += 181_000;
    r.fake.refuse = {};
    expect((await r.readAll()).started).toBe(true);
    expect(r.itemReads(STAGING)).toBe(1);
    expect(r.reader.reading.note).toBeNull();
  });

  test('MU-2 a playlist refused for another reason is one line and the next is read', async () => {
    const r = await setup(
      {
        playlists: [playlist(STAGING, 'staging'), playlist(MASTER, 'master (ii)')],
        items: { [MASTER]: songs('m', 2), [STAGING]: songs('s', 2) },
      },
      { [STAGING]: 403 },
    );
    await r.readAll();
    expect(r.itemReads(MASTER)).toBe(1);
    expect((await r.store.shelf(MASTER)).length).toBe(1);
    expect(r.reader.reading.note).toBe(handOverLine('staging'));
  });

  test('MU-2 the quiet line says what is read, in order, and ends empty', async () => {
    const r = await setup({
      playlists: [playlist(MASTER, 'master (ii)')],
      items: { [MASTER]: songs('m', 2) },
    });
    await r.readAll();
    const lines = r.events
      .filter((e) => e.event === 'music.reading')
      .map((e) => (e.payload as { line: string | null }).line);
    expect(lines).toEqual(['reading your playlists', 'reading master (ii)', null]);
    expect(r.events.some((e) => e.event === 'music.shelf')).toBe(true);
  });

  test('MU-2 ticking a playlist reads it at once; unticking keeps its shelf', async () => {
    const r = await setup({
      playlists: [playlist('mine-1', 'walking')],
      items: { 'mine-1': songs('w', 4) },
    });
    await r.readAll();
    expect(r.itemReads('mine-1')).toBe(0);
    const rows = await r.reader.choose('mine-1', true);
    expect(rows[0]!.chosen).toBe(true);
    await r.reader.idle();
    expect(r.itemReads('mine-1')).toBe(1);
    await r.reader.choose('mine-1', false);
    await r.reader.idle();
    expect((await r.store.shelf('mine-1')).length).toBe(2);
  });

  test('MU-2 a first read that failed is tried again at the next once ask', async () => {
    const r = await setup({
      playlists: [playlist(MASTER, 'master (ii)')],
      items: { [MASTER]: songs('m', 2) },
    });
    let down = true;
    const readMine = r.spotify.readMyPlaylists;
    r.spotify.readMyPlaylists = async (t) => {
      if (down) throw new OfflineError(false);
      return readMine(t);
    };
    expect((await r.readAll(true)).started).toBe(true);
    expect(r.reader.reading.note).toBe('No connection to Spotify');
    down = false;
    expect((await r.readAll(true)).started).toBe(true);
    expect((await r.store.playlists()).map((p) => p.id)).toEqual([MASTER]);
    expect(r.reader.read({ once: true })).toEqual({ started: false, note: null });
  });

  test('MU-2 a tick made while the list is read stands', async () => {
    const r = await setup({
      playlists: [playlist('mine-1', 'walking')],
      items: { 'mine-1': songs('w', 2) },
    });
    await r.readAll();
    const save = r.store.savePlaylists.bind(r.store);
    r.store.savePlaylists = async (rows) => {
      await r.store.choose('mine-1', true);
      return save(rows);
    };
    await r.readAll();
    expect((await r.store.playlists())[0]!.chosen).toBe(true);
  });
});
