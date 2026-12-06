import { describe, expect, test, vi } from 'vitest';
import { ReadStore } from '../../src/web/readStore';
import type { AnswerMeta, BibleMark, ReadBackend } from '../../src/web/readStore';
import { CACHE_FIRST_CHANNELS, KEY_STORAGE, WebTransport } from '../../src/web/transport';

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

function rig(answer: (body: Record<string, unknown>) => unknown) {
  const sent: Record<string, unknown>[] = [];
  const storage = new Map<string, string>([[KEY_STORAGE, 'k-1']]);
  const reads = new ReadStore(memoryBackend());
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
  });
  return { t, sent, reads };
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

  test('MU-3 a stored cover is never flagged by a rev move', async () => {
    const { t, sent, reads } = rig(() => ({ dataUrl: 'never' }));
    await reads.put('', 'music.cover', COVER, { dataUrl: DATA }, null);
    await reads.observe('east', 1, 1);
    await reads.observe('east', 9, 9);
    await reads.wrote('east', 10);
    expect(await reads.flagged('east')).toEqual([]);
    expect(await reads.flagged('')).toEqual([]);
    expect((await reads.get('', 'music.cover', COVER))?.stale).toBe(false);
    expect(await t.invoke('music.cover', COVER)).toEqual({ dataUrl: DATA });
    expect(sent).toHaveLength(0);
  });

  test('MU-5 a play is never kept for reading offline', async () => {
    const { t, reads } = rig(() => ({ result: 'playing', note: null }));
    const req = { playlistId: 'p1', albumUri: 'spotify:album:a1' };
    await t.invoke('music.play', req);
    await reads.settled();
    expect(await reads.has('', 'music.play', req)).toBe(false);
  });
});
