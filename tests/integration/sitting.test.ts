import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Store } from '../../src/main/db';
import { openBibleSession } from '../../src/main/db/session';
import { readRev } from '../../src/main/db/rev';
import { isWriteChannel } from '../../src/shared/ipcApp';
import { CHANNEL_REACH } from '../../src/shared/ipcPhone';
import { SITTINGS_META_ID } from '../../src/shared/sittings';
import { freshSlug, localStore } from '../helpers/db';
import { ipcFor } from '../helpers/ipc';
import { loadFixture } from '../helpers/loadFixture';

/**
 * A60 (EX-2): the counts of the bible's last sitting live in the `meta`
 * document `sittings`, written over `sitting.note` (desk) and read over
 * `sitting.last` (phone, read only).
 */
let store: Store;
beforeAll(async () => {
  store = await localStore();
});
afterAll(async () => {
  await store.close();
});

const FIRST = {
  startedAt: '2025-12-02T13:05:00.000Z',
  endedAt: '2025-12-02T15:40:00.000Z',
  counts: { 'added moments': 3, 'changed chapters': 2, 'decided openQuestions': 1 },
};
const SECOND = {
  startedAt: '2025-12-03T09:00:00.000Z',
  endedAt: '2025-12-03T09:30:00.000Z',
  counts: { 'changed characters': 1, other: 2 },
};

describe('EX-2 the last sitting in meta', () => {
  let slug: string;
  let session: Awaited<ReturnType<typeof openBibleSession>>;
  let invoke: ReturnType<typeof ipcFor>;

  beforeAll(async () => {
    slug = freshSlug('ex2');
    await loadFixture(store, slug);
    session = await openBibleSession(store, slug);
    invoke = ipcFor(() => session);
  });

  const stored = () =>
    store.db.collection(`${slug}.meta`).findOne({ _id: SITTINGS_META_ID as never });

  test('EX-2 sitting.note is a desk write channel; sitting.last is a phone read', () => {
    expect(CHANNEL_REACH['sitting.note']).toBe('desk');
    expect(CHANNEL_REACH['sitting.last']).toBe('phone');
    expect(isWriteChannel('sitting.note')).toBe(true);
    expect(isWriteChannel('sitting.last')).toBe(false);
  });

  test('EX-2 sitting.note writes the meta document and raises rev; sitting.last reads it back; a second note replaces the first', async () => {
    expect(await invoke('sitting.last', {})).toEqual({ last: null });
    expect(await stored()).toBeNull();

    const before = await readRev(session.handle);
    expect(await invoke('sitting.note', FIRST)).toEqual({});
    expect(await readRev(session.handle)).toBe(before + 1);
    expect(await stored()).toEqual({ _id: SITTINGS_META_ID, last: FIRST });
    expect(await invoke('sitting.last', {})).toEqual({ last: FIRST });

    await invoke('sitting.note', SECOND);
    expect(await readRev(session.handle)).toBe(before + 2);
    expect(await stored()).toEqual({ _id: SITTINGS_META_ID, last: SECOND });
    expect(await invoke('sitting.last', {})).toEqual({ last: SECOND });
    expect(
      await store.db.collection(`${slug}.meta`).countDocuments({ _id: SITTINGS_META_ID as never }),
    ).toBe(1);
  });

  test('EX-2 sitting.note refuses a sitting it cannot store and writes nothing', async () => {
    const was = await stored();
    await expect(invoke('sitting.note', { ...FIRST, startedAt: 'after lunch' })).rejects.toThrow();
    await expect(
      invoke('sitting.note', { ...FIRST, counts: { 'added moments': -1 } }),
    ).rejects.toThrow();
    expect(await stored()).toEqual(was);
  });

  test('EX-2 the last sitting survives a reopen of the bible', async () => {
    const again = await openBibleSession(store, slug);
    expect(await ipcFor(() => again)('sitting.last', {})).toEqual({ last: SECOND });
  });
});
