import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import {
  accountNote,
  chaptersWithAlbum,
  coverQueue,
  smallCoverAlbum,
} from '../../src/renderer/src/workspace/music/logic';
import type { HeardAlbum } from '../../src/shared/musicMeta';
import {
  BUSY_LINE,
  DECLINED_LINE,
  EXPIRED_LINE,
  NO_SIGN_IN_LINE,
  REFUSED_LINE,
  noReturnLine,
  portInUseLine,
} from '../../src/shared/domain/music/lines';
import type { PlaylistWire, ShelfAlbumWire } from '../../src/shared/ipcMusic';

/** The renderer's bridge, answered by each test: state.ts calls the channels through it. */
const invoke = vi.fn();
/**
 * What these rows call of `state.ts`. It is imported by a path held in a
 * variable so the node typecheck, which has no DOM, does not compile the
 * renderer module; the web typecheck holds its types.
 */
interface StateApi {
  setMusic(next: Record<string, unknown>): void;
  music(): {
    asked: string | null;
    playingFrom: string | null;
    playing: { albumUri: string } | null;
    playlists: PlaylistWire[] | null;
    readNote: string | null;
  };
  play(playlist: PlaylistWire, album: ShelfAlbumWire): Promise<unknown>;
  choose(id: string, on: boolean): Promise<void>;
}
const STATE_MODULE = '../../src/renderer/src/workspace/music/state';
let state: StateApi;

beforeAll(async () => {
  (globalThis as Record<string, unknown>).window = {
    api: { invoke: (c: string, r: unknown) => invoke(c, r), on: () => () => undefined },
  };
  state = (await import(/* @vite-ignore */ STATE_MODULE)) as StateApi;
});

afterEach(() => {
  invoke.mockReset();
});

const PLAYLIST: PlaylistWire = {
  id: 'p-walk',
  name: 'walking',
  uri: 'spotify:playlist:p-walk',
  order: 0,
  chosen: false,
  snapshotId: 's1',
  readAt: null,
  coverUrl: null,
};
const ALBUM: ShelfAlbumWire = {
  albumUri: 'a:1',
  album: 'Album a:1',
  artist: 'Someone',
  order: 0,
  firstTrackUri: 'spotify:track:t1',
  firstTrackAt: 0,
  hasCover: true,
};

const heard = (chapterId: string, albumUri: string, at: string): HeardAlbum => ({
  chapterId,
  albumUri,
  album: `Album ${albumUri}`,
  artist: 'Someone',
  at,
});

const HEARD = [
  heard('CH2', 'a:1', '2026-12-06T10:00:00.000Z'),
  heard('CH1', 'a:2', '2026-12-05T10:00:00.000Z'),
  heard('CH3', 'a:1', '2026-12-07T10:00:00.000Z'),
];

const PLAYING = { albumUri: 'a:9', album: 'Now', artist: 'Them' };

describe('A61 the desk music state', () => {
  test("MU-7 the small cover is the chapter being written's album when it has one", () => {
    expect(smallCoverAlbum(HEARD, 'CH1', PLAYING)).toEqual({
      albumUri: 'a:2',
      album: 'Album a:2',
      artist: 'Someone',
    });
  });

  test('MU-6 the small cover is what plays when the chapter has none, or none is picked', () => {
    expect(smallCoverAlbum(HEARD, 'CH9', PLAYING)).toEqual(PLAYING);
    expect(smallCoverAlbum(HEARD, null, PLAYING)).toEqual(PLAYING);
    expect(smallCoverAlbum(HEARD, undefined, null)).toBeNull();
  });

  test('MU-7 Chapters with this album lists every chapter that heard it, newest first', () => {
    expect(chaptersWithAlbum(HEARD, 'a:1').map((h) => h.chapterId)).toEqual(['CH3', 'CH2']);
    expect(chaptersWithAlbum(HEARD, 'a:5')).toEqual([]);
  });

  test('MU-3 covers are asked four at a time, and a second ask for one album shares the first', async () => {
    const asked: string[] = [];
    const release = new Map<string, (v: string | null) => void>();
    const q = coverQueue(
      (uri) =>
        new Promise<string | null>((resolve) => {
          asked.push(uri);
          release.set(uri, resolve);
        }),
      4,
    );
    const answers = ['a', 'b', 'c', 'd', 'e', 'f'].map((u) => q.ask(u));
    const again = q.ask('a');
    expect(again).toBe(answers[0]);
    expect(asked).toEqual(['a', 'b', 'c', 'd']);
    expect(q.inFlight()).toBe(4);
    release.get('b')!('data:b');
    await answers[1];
    await Promise.resolve();
    expect(asked).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(q.inFlight()).toBe(4);
    for (const u of ['a', 'c', 'd', 'e']) release.get(u)!(`data:${u}`);
    await Promise.all(answers.slice(0, 5));
    await Promise.resolve();
    expect(asked).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    release.get('f')!(null);
    expect(await answers[5]).toBeNull();
    expect(await again).toBe('data:a');
  });

  test('MU-3 a failed ask answers null and frees its place', async () => {
    const q = coverQueue(() => Promise.reject(new Error('gone')), 1);
    expect(await q.ask('x')).toBeNull();
    expect(q.inFlight()).toBe(0);
  });

  test('MU-9 the one plain line under the Spotify row reads critical only for a refusal', () => {
    expect(accountNote('refused', null, null)).toEqual({
      text: REFUSED_LINE,
      refusal: true,
    });
    expect(accountNote('declined', null, null)).toEqual({
      text: DECLINED_LINE,
      refusal: false,
    });
    expect(accountNote('no-return', 'http://127.0.0.1:8471/spotify', null).text).toBe(
      noReturnLine('http://127.0.0.1:8471/spotify'),
    );
    expect(accountNote('connected', null, null)).toEqual({ text: '', refusal: false });
    expect(accountNote('expired', null, null).refusal).toBe(true);
    // What Connect answered: a refusal is critical; a sign-in under way or a failed load is not.
    for (const line of [REFUSED_LINE, EXPIRED_LINE, NO_SIGN_IN_LINE, portInUseLine(8471)]) {
      expect(accountNote(null, null, line), line).toEqual({ text: line, refusal: true });
    }
    expect(accountNote(null, null, BUSY_LINE)).toEqual({ text: BUSY_LINE, refusal: false });
    expect(accountNote(null, null, 'MongoDB could not be reached.').refusal).toBe(false);
  });

  test('MU-5 the album the poll saw with no playlist, clicked again, lets the click go', async () => {
    state.setMusic({ playing: { albumUri: 'a:1', album: 'Album a:1', artist: 'Someone' } });
    state.setMusic({ playingFrom: null, asked: null });
    invoke.mockResolvedValue({ result: 'playing', note: null });
    await state.play(PLAYLIST, ALBUM);
    expect(invoke).toHaveBeenCalledWith('music.play', { playlistId: 'p-walk', albumUri: 'a:1' });
    expect(state.music().asked).toBeNull();
    expect(state.music().playingFrom).toBe('p-walk');
  });

  test('MU-5 a new album playing keeps the click until its flight takes it', async () => {
    state.setMusic({ playing: null, playingFrom: null, asked: null });
    invoke.mockResolvedValue({ result: 'playing', note: null });
    await state.play(PLAYLIST, ALBUM);
    expect(state.music().asked).toBe('a:1');
    expect(state.music().playing?.albumUri).toBe('a:1');
  });

  test('MU-2 a tick main refuses is put back, with the plain line', async () => {
    state.setMusic({ playlists: [PLAYLIST], readNote: null });
    let release: (e: Error) => void = () => undefined;
    invoke.mockReturnValue(new Promise((_, reject) => (release = reject)));
    const ticked = state.choose('p-walk', true);
    // Shown at once.
    expect(state.music().playlists?.[0]?.chosen).toBe(true);
    release(new Error('Spotify refused the request'));
    await ticked;
    expect(state.music().playlists).toEqual([PLAYLIST]);
    expect(state.music().readNote).toBe('Spotify refused the request');
  });
});
