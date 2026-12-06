import { mkdtempSync, readdirSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { COVERS_AT_ONCE, COVER_MAX_AGE, Covers } from '../../src/main/music/covers';
import { MemoryMusicStore } from '../../src/main/music/store';

/** A61 (MU-3): one cover per album, kept 30 days on the Mac, four fetches at once. */

const DAY = 24 * 60 * 60 * 1000;
const png = (n: number) => ({ bytes: Uint8Array.from([137, 80, 78, 71, n]), type: 'image/png' });
const dataOf = (n: number) =>
  `data:image/png;base64,${Buffer.from(png(n).bytes).toString('base64')}`;

async function storeWith(count: number): Promise<MemoryMusicStore> {
  const store = new MemoryMusicStore();
  const albums = Array.from({ length: count }, (_, i) => ({
    albumUri: `spotify:album:a${i}`,
    album: `A${i}`,
    artist: 'X',
    coverUrl: `https://i.scdn.co/image/a${i}`,
  }));
  await store.saveShelf(
    'p1',
    albums.map((a, i) => ({
      playlistId: 'p1',
      albumUri: a.albumUri,
      order: i,
      firstTrackUri: `t${i}`,
      firstTrackAt: i,
    })),
    albums,
  );
  return store;
}

describe('MU-3 the cover cache', () => {
  test('MU-3 a kept cover within 30 days is never fetched again', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'nc-covers-')), 'covers');
    const store = await storeWith(1);
    let fetched = 0;
    const covers = new Covers({ dir, fetchCover: async () => (fetched++, png(1)) });
    expect(await covers.coverDataUrl(store, 'spotify:album:a0')).toBe(dataOf(1));
    expect(fetched).toBe(1);
    expect(readdirSync(dir)).toHaveLength(1);
    expect(readdirSync(dir)[0]).toMatch(/^[0-9a-f]{40}\.png$/);
    const later = new Covers({
      dir,
      fetchCover: async () => (fetched++, png(2)),
      now: () => Date.now() + 29 * DAY,
    });
    expect(await later.coverDataUrl(store, 'spotify:album:a0')).toBe(dataOf(1));
    expect(await later.hasFresh('spotify:album:a0')).toBe(true);
    expect(fetched).toBe(1);
  });

  test('MU-3 past 30 days the cover is fetched again and the new one replaces the old', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'nc-covers-')), 'covers');
    const store = await storeWith(1);
    await new Covers({ dir, fetchCover: async () => png(1) }).coverDataUrl(
      store,
      'spotify:album:a0',
    );
    const file = join(dir, readdirSync(dir)[0]!);
    const old = (Date.now() - COVER_MAX_AGE - DAY) / 1000;
    utimesSync(file, old, old);
    const covers = new Covers({ dir, fetchCover: async () => png(2) });
    expect(await covers.hasFresh('spotify:album:a0')).toBe(false);
    expect(await covers.coverDataUrl(store, 'spotify:album:a0')).toBe(dataOf(2));
    expect(await covers.hasFresh('spotify:album:a0')).toBe(true);
    expect(
      await new Covers({ dir, fetchCover: async () => png(3) }).coverDataUrl(
        store,
        'spotify:album:a0',
      ),
    ).toBe(dataOf(2));
  });

  test('MU-3 a failed fetch keeps the old cover', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'nc-covers-')), 'covers');
    const store = await storeWith(1);
    await new Covers({ dir, fetchCover: async () => png(1) }).coverDataUrl(
      store,
      'spotify:album:a0',
    );
    const covers = new Covers({
      dir,
      fetchCover: async () => {
        throw new Error('down');
      },
      now: () => Date.now() + COVER_MAX_AGE + DAY,
    });
    expect(await covers.coverDataUrl(store, 'spotify:album:a0')).toBe(dataOf(1));
    // An album with no cover at all and a failed fetch answers null.
    await store.keepAlbum({
      albumUri: 'spotify:album:none',
      album: 'N',
      artist: 'X',
      coverUrl: 'u',
    });
    expect(await covers.coverDataUrl(store, 'spotify:album:none')).toBeNull();
  });

  test('MU-3 never more than four fetches at once, the first fifteen after a read', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'nc-covers-')), 'covers');
    const store = await storeWith(20);
    let running = 0;
    let most = 0;
    const asked: string[] = [];
    const covers = new Covers({
      dir,
      fetchCover: async (url) => {
        asked.push(url);
        running++;
        most = Math.max(most, running);
        await new Promise((r) => setTimeout(r, 5));
        running -= 1;
        return png(asked.length);
      },
    });
    await covers.fillFirstCovers(store, 'p1');
    expect(most).toBe(COVERS_AT_ONCE);
    expect(asked).toHaveLength(15);
    expect(readdirSync(dir)).toHaveLength(15);
    // A tile below the fold asks for its own, through the same queue.
    await Promise.all(
      Array.from({ length: 5 }, (_, i) => covers.coverDataUrl(store, `spotify:album:a${15 + i}`)),
    );
    expect(asked).toHaveLength(20);
    expect(most).toBe(COVERS_AT_ONCE);
  });

  test('MU-3 the function host keeps nothing: each cover is fetched and answered', async () => {
    const store = await storeWith(1);
    let fetched = 0;
    const covers = new Covers({ dir: null, fetchCover: async () => (fetched++, png(1)) });
    expect(await covers.coverDataUrl(store, 'spotify:album:a0')).toBe(dataOf(1));
    expect(await covers.coverDataUrl(store, 'spotify:album:a0')).toBe(dataOf(1));
    expect(fetched).toBe(2);
    expect(await covers.hasFresh('spotify:album:a0')).toBe(false);
    await covers.fillFirstCovers(store, 'p1');
    expect(fetched).toBe(2);
  });
});
