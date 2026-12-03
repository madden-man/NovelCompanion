import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { REGISTRY, createBible, schemaVersion } from '../../src/main/db';
import type { Store } from '../../src/main/db';
import { LATEST_SCHEMA_VERSION, migrations } from '../../src/main/db/migrations';
import { openBibleSession } from '../../src/main/db/session';
import { SITTINGS_META_ID } from '../../src/shared/sittings';
import { freshSlug, localStore } from '../helpers/db';

let store: Store;
beforeAll(async () => {
  store = await localStore();
});
afterAll(async () => {
  await store.close();
});

describe('PH-20 EX-2 migration 19 marks the sittings shape', () => {
  test('PH-20 EX-2 the schema version is 19, the sittings migration last', () => {
    expect(LATEST_SCHEMA_VERSION).toBe(19);
    expect(migrations.at(-1)!.version).toBe(19);
    expect(migrations.at(-1)!.name).toBe(
      'sittings: the bible keeps the counts of its last sitting',
    );
  });

  test('EX-2 opening a version 18 bible writes nothing, and the first note makes the document', async () => {
    const slug = freshSlug('m19-old');
    const bible = await createBible(store, slug, 'Old');
    await store.db
      .collection(REGISTRY)
      .updateOne({ _id: slug as never }, { $set: { schemaVersion: 18 } });
    const metaBefore = await bible.collection('meta').find({}).sort({ _id: 1 }).toArray();
    const open = await openBibleSession(store, slug);
    expect(await schemaVersion(open.handle)).toBe(19);
    expect(await bible.collection('meta').find({}).sort({ _id: 1 }).toArray()).toEqual(metaBefore);
    expect(open.repo.lastSitting()).toBeNull();
    const last = {
      startedAt: '2025-12-02T13:05:00.000Z',
      endedAt: '2025-12-02T15:40:00.000Z',
      counts: { 'added moments': 3 },
    };
    await open.repo.noteSitting(last);
    expect(open.repo.lastSitting()).toEqual(last);
    expect(await bible.collection('meta').findOne({ _id: SITTINGS_META_ID as never })).toEqual({
      _id: SITTINGS_META_ID,
      last,
    });
  });
});
