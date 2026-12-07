import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { REGISTRY, createBible, schemaVersion } from '../../src/main/db';
import type { Store } from '../../src/main/db';
import { LATEST_SCHEMA_VERSION, migrations } from '../../src/main/db/migrations';
import { openBibleSession } from '../../src/main/db/session';
import { MUSIC_META_ID } from '../../src/shared/musicMeta';
import { freshSlug, localStore } from '../helpers/db';

let store: Store;
beforeAll(async () => {
  store = await localStore();
});
afterAll(async () => {
  await store.close();
});

describe('PH-20 MU-7 migration 20 marks the music shape', () => {
  test('PH-20 MU-7 the schema version is 20, the music migration last', () => {
    expect(LATEST_SCHEMA_VERSION).toBe(20);
    expect(migrations.at(-1)!.version).toBe(20);
    expect(migrations.at(-1)!.name).toBe('music: each chapter remembers the first album it heard');
  });

  test('MU-7 opening a version 19 bible writes nothing, and the first heard album makes the document', async () => {
    const slug = freshSlug('m20-old');
    const bible = await createBible(store, slug, 'Old');
    await store.db
      .collection(REGISTRY)
      .updateOne({ _id: slug as never }, { $set: { schemaVersion: 19 } });
    const metaBefore = await bible.collection('meta').find({}).sort({ _id: 1 }).toArray();
    const open = await openBibleSession(store, slug);
    expect(await schemaVersion(open.handle)).toBe(20);
    expect(await bible.collection('meta').find({}).sort({ _id: 1 }).toArray()).toEqual(metaBefore);
    expect(open.repo.heardAlbums()).toEqual([]);
    const album = { albumUri: 'spotify:album:a1', album: 'Blue', artist: 'Joni Mitchell' };
    const heard = await open.repo.noteHeard('ch-1', album, new Date('2026-12-06T10:00:00.000Z'));
    expect(heard).toEqual({ chapterId: 'ch-1', ...album, at: '2026-12-06T10:00:00.000Z' });
    expect(await bible.collection('meta').findOne({ _id: MUSIC_META_ID as never })).toEqual({
      _id: MUSIC_META_ID,
      heard: [heard],
    });
  });
});
