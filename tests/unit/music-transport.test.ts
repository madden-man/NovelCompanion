import { describe, expect, test, vi } from 'vitest';
import { ReadStore } from '../../src/web/readStore';
import type { AnswerMeta, BibleMark, ReadBackend } from '../../src/web/readStore';
import {
  CACHE_FIRST_CHANNELS,
  CACHE_FIRST_MAX_AGE_MS,
  KEY_STORAGE,
  WebTransport,
} from '../../src/web/transport';

/** A61 (MU-3, D6): `music.cover` is answered from the phone's read store first. */

function memoryBackend(): ReadBackend {
  const metas = new Map<string, AnswerMeta>();
  const values = new Map<string, string>();
  const bibles = new Map<string, BibleMark>();
  return {
    load: async () => ({ metas: [...metas.values()], bibles: [...bibles.values()] }),
    value: async (k) => values.get(k),
    put: async (m, v) => {
      metas.set(m.key, m);
      values.set(m.key, v);
    },
    remove: async (keys) => {
      for (const k of keys) {
        metas.delete(k);
        values.delete(k);
      }
    },
    mark: async (m) => void bibles.set(m.bible, m),
    clear: async () => {
      metas.clear();
      values.clear();
      bibles.clear();
    },
  };
}

function rig(
  answer: (body: Record<string, unknown>) => unknown,
  clock = { now: 1_000_000 },
  limits?: { answer: number; store: number },
) {
  const sent: Record<string, unknown>[] = [];
  const storage = new Map<string, string>([[KEY_STORAGE, 'k-1']]);
  const reads = new ReadStore(memoryBackend(), limits, () => clock.now);
  const fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    sent.push(body);
    return new Response(JSON.stringify({ result: answer(body), events: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'X-NC-Build': 'b-1' },
    });
  });
  const t = new WebTransport({
    fetch: fetch as unknown as typeof globalThis.fetch,
    storage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    },
    buildId: 'b-1',
    reads,
    now: () => clock.now,
  });
  return { t, sent, reads, clock };
}

const COVER = { albumUri: 'spotify:album:a1' };
const DATA = 'data:image/png;base64,iVBORw0KGgo=';

describe('MU-3 the one cache-first channel', () => {
  test('MU-3 music.cover is the one cache-first channel', () => {
    expect(CACHE_FIRST_CHANNELS).toEqual(['music.cover']);
  });

  test('MU-3 a stored cover is answered from the store with no request', async () => {
    const { t, sent, reads } = rig(() => ({ dataUrl: 'never' }));
    await reads.put('', 'music.cover', COVER, { dataUrl: DATA }, null);
    expect(await t.invoke('music.cover', COVER)).toEqual({ dataUrl: DATA });
    expect(sent).toHaveLength(0);
  });

  test('MU-3 a cover not stored is asked for, stored, and the next ask sends nothing', async () => {
    const { t, sent, reads } = rig(() => ({ dataUrl: DATA }));
    expect(await t.invoke('music.cover', COVER)).toEqual({ dataUrl: DATA });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ channel: 'music.cover', request: COVER, bible: null });
    await reads.settled();
    expect(await reads.has('', 'music.cover', COVER)).toBe(true);
    expect(await t.invoke('music.cover', COVER)).toEqual({ dataUrl: DATA });
    expect(sent).toHaveLength(1);
  });

  test('MU-3 a stored answer with no cover is asked again', async () => {
    const { t, sent, reads } = rig(() => ({ dataUrl: DATA }));
    await reads.put('', 'music.cover', COVER, { dataUrl: null }, null);
    expect(await t.invoke('music.cover', COVER)).toEqual({ dataUrl: DATA });
    expect(sent).toHaveLength(1);
  });

  test('MU-3 after a rev move a stored cover is still answered from the store with no request', async () => {
    const { t, sent, reads } = rig(() => ({ dataUrl: 'never' }));
    await reads.put('', 'music.cover', COVER, { dataUrl: DATA }, null);
    await reads.observe('east', 1, 1);
    await reads.observe('east', 9, 9);
    await reads.wrote('east', 10);
    expect(await t.invoke('music.cover', COVER)).toEqual({ dataUrl: DATA });
    expect(sent).toHaveLength(0);
  });

  test('MU-3 a stored cover older than 30 days is asked again', async () => {
    const { t, sent, reads, clock } = rig(() => ({ dataUrl: 'data:image/png;base64,bmV3' }));
    await reads.put('', 'music.cover', COVER, { dataUrl: DATA }, null);
    clock.now += CACHE_FIRST_MAX_AGE_MS - 1;
    expect(await t.invoke('music.cover', COVER)).toEqual({ dataUrl: DATA });
    expect(sent).toHaveLength(0);
    clock.now += 2;
    expect(await t.invoke('music.cover', COVER)).toEqual({ dataUrl: 'data:image/png;base64,bmV3' });
    expect(sent).toHaveLength(1);
  });

  test('PH-25 MU-3 a cover takes no place in the screen map', async () => {
    const { t } = rig(() => ({ dataUrl: DATA }));
    await t.invoke('music.cover', COVER);
    expect((t as unknown as { screen: Map<string, string> }).screen.size).toBe(0);
  });

  test('PH-25 MU-3 a full store lets covers go first, oldest first, before any bible read', async () => {
    const clock = { now: 1 };
    const reads = new ReadStore(memoryBackend(), { answer: 100, store: 120 }, () => clock.now++);
    await reads.put('east', 'entry.get', { id: 'old-page' }, { text: 'x'.repeat(30) }, 1);
    await reads.put('', 'music.cover', { albumUri: 'a1' }, { dataUrl: 'y'.repeat(20) }, null);
    await reads.put('', 'music.cover', { albumUri: 'a2' }, { dataUrl: 'y'.repeat(20) }, null);
    await reads.put('east', 'entry.get', { id: 'new-page' }, { text: 'z'.repeat(30) }, 1);
    // Over the cap: the oldest cover goes, the older bible read stays.
    expect(await reads.has('', 'music.cover', { albumUri: 'a1' })).toBe(false);
    expect(await reads.has('', 'music.cover', { albumUri: 'a2' })).toBe(true);
    expect(await reads.has('east', 'entry.get', { id: 'old-page' })).toBe(true);
    expect(await reads.has('east', 'entry.get', { id: 'new-page' })).toBe(true);
  });

  test('MU-6 what is playing is never kept for reading offline', async () => {
    const { t, reads } = rig(() => ({ playing: null }));
    await t.invoke('music.now', {});
    await reads.settled();
    expect(await reads.has('', 'music.now', {})).toBe(false);
  });

  test('MU-5 a play is never kept for reading offline', async () => {
    const { t, reads } = rig(() => ({ result: 'playing', note: null }));
    const req = { playlistId: 'p1', albumUri: 'spotify:album:a1' };
    await t.invoke('music.play', req);
    await reads.settled();
    expect(await reads.has('', 'music.play', req)).toBe(false);
  });
});
