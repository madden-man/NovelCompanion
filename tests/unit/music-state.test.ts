import { describe, expect, test } from 'vitest';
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
  REFUSED_LINE,
  noReturnLine,
} from '../../src/shared/domain/music/lines';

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

  test("MU-9 the one plain line under the Spotify row reads critical only for Spotify's refusals", () => {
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
    expect(accountNote(null, null, BUSY_LINE)).toEqual({
      text: BUSY_LINE,
      refusal: true,
    });
  });
});
