import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest';
import { ulid } from 'ulid';
import type { Db } from 'mongodb';
import type { Store } from '../../src/main/db';
import { openBibleSession } from '../../src/main/db/session';
import { readRev } from '../../src/main/db/rev';
import { ALLOW_TEST_URI_ENV, TEST_DB_NAME_ENV, TEST_URI_ENV } from '../../src/main/host/uri';
import { withTokens } from '../../src/main/music/connect';
import { MUSIC_TEST_ENV } from '../../src/main/music/handlers';
import { createRpc } from '../../src/server/rpc';
import type { Rpc } from '../../src/server/rpc';
import { FakeSpotifyServer } from '../../src/main/music/fake';
import { TokenError, createSpotify } from '../../src/main/music/spotify';
import { MUSIC_COLLECTIONS, MongoMusicStore } from '../../src/main/music/store';
import type { Account, MusicStore } from '../../src/main/music/store';
import { FakeSpotify } from '../../src/shared/ipcMusic';
import { MUSIC_META_ID } from '../../src/shared/musicMeta';
import { freshSlug, localStore } from '../helpers/db';
import { ipcFor } from '../helpers/ipc';
import { loadFixture } from '../helpers/loadFixture';

/**
 * A61 (MU-1, MU-3, MU-7, MU-10): the music collections on the local replica
 * set, the chapter's album in the bible's `meta`, and two sides racing one
 * rotating refresh token. The app-wide collections are tried in a database of
 * this file's own, so parallel files never meet.
 */
let store: Store;
let db: Db;
beforeAll(async () => {
  store = await localStore();
  db = store.client.db(`music_it_${ulid().toLowerCase()}`);
});
afterAll(async () => {
  await db.dropDatabase();
  await store.close();
});

const account = (refreshToken: string, expiresAt = 0): Account => ({
  id: 'tommy',
  name: 'Tommy',
  tokens: { accessToken: 'old-access', refreshToken, expiresAt },
  connectedAt: 1,
});

describe('MU-10 the music store over the four collections', () => {
  test('MU-1 the account round trip keeps the named ticks across token saves, and Disconnect removes it', async () => {
    const music = new MongoMusicStore(db);
    expect(await music.account()).toBeNull();
    await music.saveAccount(account('r1', 5));
    await music.tick(['p1', 'p2']);
    await music.tick(['p2', 'p3']);
    await music.saveAccount({ ...account('r2', 9) });
    expect(await music.account()).toEqual(account('r2', 9));
    expect(await music.ticked()).toEqual(['p1', 'p2', 'p3']);
    expect(await db.collection(MUSIC_COLLECTIONS.account).countDocuments()).toBe(1);
    await music.saveAccount(null);
    expect(await music.account()).toBeNull();
    expect(await music.ticked()).toEqual([]);
  });

  test('MU-2 MU-3 playlists, shelves and albums round trip; an album gone leaves that shelf only', async () => {
    const music = new MongoMusicStore(db);
    const row = (id: string, order: number) => ({
      id,
      name: `List ${id}`,
      uri: `spotify:playlist:${id}`,
      order,
      chosen: false,
      snapshotId: '',
      readAt: null,
      coverUrl: null,
    });
    await music.savePlaylists([row('b', 1), row('a', 0), row('c', 2)]);
    expect((await music.playlists()).map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect((await music.choose('b', true))?.chosen).toBe(true);
    // A list read written over a tick keeps the tick: `chosen` is taken only by a new row.
    await music.savePlaylists([row('b', 1)]);
    expect((await music.playlists())[1]!.chosen).toBe(true);
    expect(await music.choose('nope', true)).toBeNull();
    await music.markRead('b', 's9', '2026-12-06T10:00:00.000Z');
    expect((await music.playlists())[1]).toMatchObject({
      chosen: true,
      snapshotId: 's9',
      readAt: '2026-12-06T10:00:00.000Z',
    });

    const album = (n: number, coverUrl: string | null = `https://i/${n}`) => ({
      albumUri: `spotify:album:${n}`,
      album: `A${n}`,
      artist: 'X',
      coverUrl,
    });
    const shelf = (playlistId: string, ns: number[]) =>
      ns.map((n, order) => ({
        playlistId,
        albumUri: `spotify:album:${n}`,
        order,
        firstTrackUri: `spotify:track:${n}`,
        firstTrackAt: order * 3,
      }));
    await music.saveShelf('a', shelf('a', [1, 2, 3]), [album(1), album(2), album(3)]);
    await music.saveShelf('b', shelf('b', [3, 1]), [album(3, null), album(1)]);
    expect((await music.shelf('a')).map((r) => r.albumUri)).toEqual([
      'spotify:album:1',
      'spotify:album:2',
      'spotify:album:3',
    ]);
    expect((await music.shelf('b'))[0]).toEqual({
      playlistId: 'b',
      albumUri: 'spotify:album:3',
      order: 0,
      firstTrackUri: 'spotify:track:3',
      firstTrackAt: 0,
      album: 'A3',
      artist: 'X',
      // An empty cover address never wipes the one kept.
      coverUrl: 'https://i/3',
    });
    expect(await db.collection(MUSIC_COLLECTIONS.albums).countDocuments()).toBe(3);
    // Album 2 leaves playlist a: its shelf row goes, its album row stays.
    await music.saveShelf('a', shelf('a', [3, 1]), [album(3), album(1)]);
    expect((await music.shelf('a')).map((r) => r.albumUri)).toEqual([
      'spotify:album:3',
      'spotify:album:1',
    ]);
    expect(await music.album('spotify:album:2')).toEqual(album(2));
    await music.keepAlbum({
      albumUri: 'spotify:album:9',
      album: 'Heard',
      artist: 'Y',
      coverUrl: null,
    });
    await music.keepAlbum({
      albumUri: 'spotify:album:9',
      album: 'Other',
      artist: 'Z',
      coverUrl: 'u9',
    });
    expect(await music.album('spotify:album:9')).toEqual({
      albumUri: 'spotify:album:9',
      album: 'Heard',
      artist: 'Y',
      coverUrl: 'u9',
    });
    await music.removePlaylists(['a']);
    expect((await music.playlists()).map((p) => p.id)).toEqual(['b', 'c']);
    expect(await music.shelf('a')).toEqual([]);
    expect((await music.shelf('b')).length).toBe(2);
  });
});

describe('MU-7 a chapter remembers its album', () => {
  let slug: string;
  let invoke: ReturnType<typeof ipcFor>;
  let session: Awaited<ReturnType<typeof openBibleSession>>;

  beforeAll(async () => {
    slug = freshSlug('mu7');
    await loadFixture(store, slug);
    session = await openBibleSession(store, slug);
    invoke = ipcFor(() => session);
  });

  const first = { albumUri: 'spotify:album:a1', album: 'Blue', artist: 'Joni Mitchell' };
  const second = { albumUri: 'spotify:album:a2', album: 'Hejira', artist: 'Joni Mitchell' };

  test('MU-7 music.heard writes once per chapter and raises rev', async () => {
    expect(await invoke('music.heardList', {})).toEqual({ heard: [] });
    const before = await readRev(session.handle);
    const { heard } = await invoke('music.heard', { chapterId: 'ch-1', album: first });
    expect(heard).toMatchObject({ chapterId: 'ch-1', ...first });
    expect(await readRev(session.handle)).toBe(before + 1);
    // The chapter has its album: nothing is written, and it never changes.
    expect(await invoke('music.heard', { chapterId: 'ch-1', album: second })).toEqual({
      heard: null,
    });
    expect(await readRev(session.handle)).toBe(before + 1);
    const doc = await store.db.collection(`${slug}.meta`).findOne({ _id: MUSIC_META_ID as never });
    expect(doc).toEqual({ _id: MUSIC_META_ID, heard: [heard] });
  });

  test('MU-7 music.heardList answers newest first', async () => {
    await session.repo.noteHeard('ch-2', second, new Date('2030-01-02T00:00:00.000Z'));
    await session.repo.noteHeard('ch-3', first, new Date('2029-06-01T00:00:00.000Z'));
    const { heard } = await invoke('music.heardList', {});
    expect(heard.map((h) => h.chapterId)).toEqual(['ch-2', 'ch-3', 'ch-1']);
    const again = await openBibleSession(store, slug);
    expect((await ipcFor(() => again)('music.heardList', {})).heard).toEqual(heard);
  });
});

describe('MU-1 two sides and one rotating refresh token', () => {
  const spec = () => FakeSpotify.parse({ account: { id: 'tommy', name: 'Tommy' } });

  /** A side whose first look at the account was taken before the other side refreshed. */
  function staleFirst(real: MusicStore, stale: Account): MusicStore {
    let first = true;
    return new Proxy(real, {
      get(target, prop, receiver) {
        if (prop === 'account') {
          return async () => {
            if (first) {
              first = false;
              return structuredClone(stale);
            }
            return target.account();
          };
        }
        const value = Reflect.get(target, prop, receiver) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }

  test('MU-1 a refresh refused with invalid_grant uses the tokens the other side stored, and stays connected', async () => {
    const shared = store.client.db(`music_race_${ulid().toLowerCase()}`);
    try {
      const fake = new FakeSpotifyServer(spec());
      const events: unknown[] = [];
      const broadcast = ((e: string, p: unknown) => void events.push([e, p])) as never;
      const mac = new MongoMusicStore(shared);
      await mac.saveAccount(account('seed-refresh'));
      const old = (await mac.account())!;
      const sideA = { store: mac, spotify: createSpotify({ fetchImpl: fake.fetch }), broadcast };
      const name = await withTokens(sideA, (t) => sideA.spotify.account(t));
      expect(name.name).toBe('Tommy');
      const afterA = (await mac.account())!;
      expect(afterA.tokens.refreshToken).toBe('fake-refresh-1');

      const phone = staleFirst(new MongoMusicStore(shared), old);
      const sideB = { store: phone, spotify: createSpotify({ fetchImpl: fake.fetch }), broadcast };
      const used: string[] = [];
      await withTokens(sideB, async (t) => {
        used.push(t.accessToken);
        return null;
      });
      expect(used).toEqual(['fake-access-1']);
      expect(await mac.account()).not.toBeNull();
      expect(events).toEqual([]);
    } finally {
      await shared.dropDatabase();
    }
  });

  test('MU-1 with nothing newer stored, invalid_grant disconnects both sides and music.changed says expired', async () => {
    const shared = store.client.db(`music_race_${ulid().toLowerCase()}`);
    try {
      const fake = new FakeSpotifyServer(spec());
      const events: unknown[] = [];
      const broadcast = ((e: string, p: unknown) => void events.push([e, p])) as never;
      const music = new MongoMusicStore(shared);
      // The refresh token was spent already (by a side that never stored what it got).
      await createSpotify({ fetchImpl: fake.fetch }).refresh(account('spent').tokens);
      await music.saveAccount(account('spent'));
      const side = { store: music, spotify: createSpotify({ fetchImpl: fake.fetch }), broadcast };
      const e = await withTokens(side, async () => null).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(TokenError);
      expect(await music.account()).toBeNull();
      expect(await new MongoMusicStore(shared).account()).toBeNull();
      expect(events).toEqual([
        ['music.changed', { connected: false, name: null, outcome: 'expired' }],
      ]);
    } finally {
      await shared.dropDatabase();
    }
  });
});

describe('MU-10 the function serves the music channels', () => {
  const KEY = 'phone-key-for-the-music-tests';
  const name = `music_rpc_${ulid().toLowerCase()}`;
  const saved: Record<string, string | undefined> = {};
  const vars = (): Record<string, string> => ({
    [TEST_URI_ENV]: inject('mongoUri'),
    [ALLOW_TEST_URI_ENV]: '1',
    [TEST_DB_NAME_ENV]: name,
    [MUSIC_TEST_ENV]: JSON.stringify({
      account: { id: 'tommy', name: 'Tommy' },
      playlists: [{ id: 'mine-1', name: 'walking' }],
      items: {
        'mine-1': [
          { uri: 'spotify:track:t0', albumUri: 'spotify:album:a0', album: 'A0', artist: 'X' },
        ],
      },
      devices: [{ id: 'phone-1', name: "Tommy's iPhone", type: 'Smartphone' }],
    }),
  });
  let rpc: Rpc;

  beforeAll(() => {
    for (const [k, v] of Object.entries(vars())) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
    rpc = createRpc({ env: { NC_PHONE_KEY: KEY }, freshen: async () => ({ moved: false }) });
  });
  afterAll(async () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) Reflect.deleteProperty(process.env, k);
      else process.env[k] = v;
    }
    await store.client.db(name).dropDatabase();
  });

  const call = async (channel: string, request: unknown) => {
    const res = await rpc(
      new Request('http://localhost/rpc', {
        method: 'POST',
        headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel, request, bible: null }),
      }),
    );
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  test('MU-10 the fake from NOVEL_COMPANION_TEST_MUSIC answers the phone channels with no bible named; the desk channels are refused', async () => {
    const status = await call('music.status', {});
    expect(status.body.result).toEqual({
      connected: false,
      name: null,
      redirect: null,
      reading: { line: null, note: null },
    });
    const finish = await call('music.finish', {
      code: 'fake-code',
      state: 'st',
      expectedState: 'st',
      verifier: 'v'.repeat(43),
      redirect: 'https://nc.example/',
    });
    expect(finish.body).toEqual({
      result: { outcome: 'connected', name: 'Tommy' },
      events: [
        {
          event: 'music.changed',
          payload: { connected: true, name: 'Tommy', outcome: 'connected' },
        },
      ],
    });
    expect((await call('music.status', {})).body.result).toMatchObject({ connected: true });
    expect((await call('music.read', {})).status).toBe(403);
    expect((await call('music.choose', { id: 'mine-1', chosen: true })).status).toBe(403);
    expect((await call('music.playlists', {})).body.result).toEqual({ playlists: [] });
    expect(
      (await call('music.play', { playlistId: 'mine-1', albumUri: 'spotify:album:a0' })).body
        .result,
    ).toEqual({ result: 'no-song', note: 'Read again in Settings on the Mac, then tap' });
    expect((await call('music.now', {})).body.result).toEqual({ playing: null });
    expect((await call('music.cover', { albumUri: 'spotify:album:none' })).body.result).toEqual({
      dataUrl: null,
    });
    expect((await call('music.disconnect', {})).body.result).toEqual({});
    expect((await call('music.status', {})).body.result).toMatchObject({ connected: false });
  });
});
