import { describe, expect, test } from 'vitest';
import { scanPoem } from '../../src/shared/domain/sound/scan';
import type { WordResult } from '../../src/shared/domain/words';
import {
  MAX_IN_FLIGHT,
  correct,
  scanOptions,
  wantedLookups,
} from '../../src/renderer/src/workspace/words/soundLookups';
import type { SoundCaches, SoundKind } from '../../src/renderer/src/workspace/words/soundLookups';

const caches = (): SoundCaches => ({ syllables: new Map(), rhymes: new Map(), pending: new Set() });
const row = (word: string, syllables: number | null = null): WordResult => ({
  word,
  score: 1,
  partsOfSpeech: [],
  syllables,
});

describe('EX-3 the Datamuse corrections of the Sound scan', () => {
  test('EX-3 each distinct word is asked once for its count, and each end word for its rhymes', () => {
    const c = caches();
    c.syllables.set('the', 1);
    expect(wantedLookups('The fire, the fire\nBlue through', c)).toEqual([
      { kind: 'rhymes', word: 'fire' },
      { kind: 'rhymes', word: 'through' },
      { kind: 'syllables', word: 'fire' },
      { kind: 'syllables', word: 'blue' },
      { kind: 'syllables', word: 'through' },
    ]);
  });

  test('EX-3 the answers correct the counts and the rhymes, and an unknown rhyme is never false', async () => {
    const c = caches();
    const answers: Record<string, WordResult[]> = {
      'syllables:fire': [row('fire', 2)],
      'syllables:blue': [row('blue', 1)],
      // Datamuse spells it differently: that count is not this word's.
      'syllables:through': [row('thorough', 2)],
      'rhymes:blue': [row('through', 1), row('true blue', 2)],
      'rhymes:through': [],
    };
    let answered = 0;
    const r = await correct(
      'fire blue\nfire through',
      c,
      async (kind: SoundKind, word: string) => answers[`${kind}:${word}`] ?? [],
      () => answered++,
    );
    expect(r.error).toBeNull();
    // through's count came with blue's rhymes, so its own count was never asked.
    expect(c.syllables.get('fire')).toBe(2);
    expect(c.syllables.get('through')).toBe(1);
    expect(c.syllables.has('true blue')).toBe(false);
    expect(answered).toBe(r.asked);
    expect(r.asked).toBe(4);
    const scan = scanPoem('fire blue\nfire through', scanOptions(c));
    expect(scan.lines.map((l) => [l.syllables, l.estimated, l.letter])).toEqual([
      [3, false, 'A'],
      [3, false, 'A'],
    ]);
    const opts = scanOptions(c);
    expect(opts.rhymes?.('through', 'blue')).toBe(true);
    expect(opts.rhymes?.('fire', 'blue')).toBeNull();
  });

  test('EX-3 a count that does not match the asked word is kept as none and not asked again', async () => {
    const c = caches();
    await correct(
      'thru',
      c,
      async (kind) => (kind === 'syllables' ? [row('through', 1)] : []),
      () => {},
    );
    expect(c.syllables.get('thru')).toBeNull();
    expect(wantedLookups('thru', c)).toEqual([]);
    expect(scanPoem('thru', scanOptions(c)).lines[0]?.estimated).toBe(true);
  });

  test('EX-3 at most four lookups wait at once', async () => {
    const c = caches();
    let waiting = 0;
    let most = 0;
    await correct(
      'one two three four five six seven eight nine ten',
      c,
      async () => {
        waiting++;
        most = Math.max(most, waiting);
        await new Promise((r) => setTimeout(r, 2));
        waiting--;
        return [];
      },
      () => {},
    );
    expect(MAX_IN_FLIGHT).toBe(4);
    expect(most).toBe(4);
  });

  test('EX-3 after the first failure nothing more is asked, and the failed word is left to retry', async () => {
    const c = caches();
    const asked: string[] = [];
    const offline = new Error('The app could not reach Datamuse.');
    const r = await correct(
      'a b c d e f g h',
      c,
      async (kind, word) => {
        asked.push(`${kind}:${word}`);
        if (word === 'a') throw offline;
        await new Promise((res) => setTimeout(res, 5));
        return [];
      },
      () => {},
    );
    expect(r.error).toBe(offline);
    // The first four went out together; once one failed no fifth was sent.
    expect(asked).toEqual(['rhymes:h', 'syllables:a', 'syllables:b', 'syllables:c']);
    expect(c.syllables.has('a')).toBe(false);
    expect(wantedLookups('a', c).map((t) => t.word)).toContain('a');
    expect(c.pending.size).toBe(0);
  });
});
