import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest';
import { openBible } from '../../src/main/db';
import type { Store } from '../../src/main/db';
import { BIBLE_SETTINGS_ID } from '../../src/main/db/repository';
import { openBibleSession } from '../../src/main/db/session';
import { ALLOW_TEST_URI_ENV, TEST_DB_NAME_ENV, TEST_URI_ENV } from '../../src/main/host/uri';
import type { ServerEnv } from '../../src/server/host';
import { createRpc } from '../../src/server/rpc';
import type { Rpc, RpcEnvelope } from '../../src/server/rpc';
import type { Response as ChannelResponse } from '../../src/shared/ipc';
import { freshSlug, localStore } from '../helpers/db';
import { loadFixture } from '../helpers/loadFixture';

/**
 * A60 (EX-10): `bible.list` names each bible's imprint, read from its `meta`
 * settings document, so the shelf can dress each card in its own imprint.
 * Proved through the handler table the desk and the function both serve.
 */
const KEY = 'phone-key-for-the-shelf';
const env: ServerEnv = { NC_PHONE_KEY: KEY, NC_BUILD_ID: 'build-a60-shelf' };
let store: Store;
let rpc: Rpc;

beforeAll(async () => {
  process.env[TEST_URI_ENV] = inject('mongoUri');
  process.env[ALLOW_TEST_URI_ENV] = '1';
  Reflect.deleteProperty(process.env, TEST_DB_NAME_ENV);
  store = await localStore();
  rpc = createRpc({
    env,
    now: () => new Date('2026-12-03T10:00:00.000Z'),
    freshen: async () => ({ moved: false }),
  });
});
afterAll(async () => {
  await store.close();
});

async function bibleList(): Promise<ChannelResponse<'bible.list'>> {
  const res = await rpc(
    new Request('http://localhost/rpc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
      body: JSON.stringify({ channel: 'bible.list', request: {}, bible: null }),
    }),
  );
  expect(res.status).toBe(200);
  return ((await res.json()) as RpcEnvelope).result as ChannelResponse<'bible.list'>;
}

describe('EX-10 the bible list carries each bible imprint', () => {
  test('EX-10 bible.list gives each bible its imprint: the stored one, saga when none is set, saga when the settings cannot be read', async () => {
    const fantasy = (await loadFixture(store, freshSlug('ex10-fantasy'))).id;
    const poetry = (await loadFixture(store, freshSlug('ex10-poetry'))).id;
    const plain = (await loadFixture(store, freshSlug('ex10-plain'))).id;
    const odd = (await loadFixture(store, freshSlug('ex10-odd'))).id;
    for (const [slug, imprint] of [
      [fantasy, 'fantasy'],
      [poetry, 'poetry'],
    ] as const) {
      const open = await openBibleSession(store, slug);
      await open.repo.setBibleSettings({ imprint });
    }
    // A settings document the app cannot read as an imprint.
    await (
      await openBible(store, odd)
    )
      .collection('meta')
      .updateOne(
        { _id: BIBLE_SETTINGS_ID as never },
        { $set: { imprint: 'gothic' } },
        { upsert: true },
      );

    const list = await bibleList();
    expect(list.connection).toBe('connected');
    const byId = new Map(list.bibles.map((b) => [b.id, b]));
    expect(byId.get(fantasy)).toMatchObject({ id: fantasy, imprint: 'fantasy' });
    expect(byId.get(poetry)).toMatchObject({ id: poetry, imprint: 'poetry' });
    expect(byId.get(plain)).toMatchObject({ id: plain, imprint: 'saga' });
    expect(byId.get(odd)).toMatchObject({ id: odd, imprint: 'saga' });
    // Every bible has exactly its ID, its name and its imprint.
    for (const b of list.bibles) expect(Object.keys(b).sort()).toEqual(['id', 'imprint', 'name']);
  });
});
