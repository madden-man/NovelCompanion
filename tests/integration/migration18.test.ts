import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { REGISTRY, createBible, schemaVersion } from '../../src/main/db';
import type { Store } from '../../src/main/db';
import { LATEST_SCHEMA_VERSION, migrations } from '../../src/main/db/migrations';
import { openBibleSession } from '../../src/main/db/session';
import { freshSlug, localStore } from '../helpers/db';

let store: Store;
beforeAll(async () => {
  store = await localStore();
});
afterAll(async () => {
  await store.close();
});

describe('PH-20 DS-3 migration 18 marks the imprint in the bible settings', () => {
  test('PH-20 the imprint migration is version 18', () => {
    expect(LATEST_SCHEMA_VERSION).toBe(19);
    expect(migrations[17]!.version).toBe(18);
    expect(migrations[17]!.name).toMatch(/^imprint/);
  });

  test('DS-3 opening a version 17 bible writes nothing, it reads Family saga, and a pick is stored', async () => {
    const slug = freshSlug('m18-old');
    const bible = await createBible(store, slug, 'Old');
    await store.db
      .collection(REGISTRY)
      .updateOne({ _id: slug as never }, { $set: { schemaVersion: 17 } });
    const metaBefore = await bible.collection('meta').find({}).sort({ _id: 1 }).toArray();
    const open = await openBibleSession(store, slug);
    expect(await schemaVersion(open.handle)).toBe(19);
    expect(await bible.collection('meta').find({}).sort({ _id: 1 }).toArray()).toEqual(metaBefore);
    expect(open.repo.bibleSettings()).toMatchObject({ imprint: 'saga', plainNames: false });
    await open.repo.setBibleSettings({ imprint: 'poetry', plainNames: true });
    expect(open.repo.bibleSettings()).toMatchObject({ imprint: 'poetry', plainNames: true });
    const doc = await bible.collection('meta').findOne({ _id: 'bibleSettings' as never });
    expect(doc).toMatchObject({ imprint: 'poetry', plainNames: true });
  });
});
