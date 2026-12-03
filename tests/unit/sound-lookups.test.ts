import { describe, expect, test } from 'vitest';
import { scanPoem } from '../../src/shared/domain/sound/scan';
import type { WordResult } from '../../src/shared/domain/words';
import {
  MAX_IN_FLIGHT,
  correct,
  scanOptions,
  wantedLookups,
} from '../../src/renderer/src/workspace/words/soundLookups';
import {
  keepSource,
  keepTyped,
  soundSitting,
  startSoundSitting,
} from '../../src/renderer/src/workspace/words/soundSitting';
import type { SoundCaches, SoundKind } from '../../src/renderer/src/workspace/words/soundLookups';

const caches = (): SoundCaches => ({
  syllables: new Map(),
  rhymes: new Map(),
  pending: new Set(),
  inFlight: 0,
  waiting: [],
});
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

  test('EX-3 two passes at once still keep to four lookups waiting, and a stale pass stops', async () => {
    const c = caches();
    let waiting = 0;
    let most = 0;
    const lookup = async () => {
      waiting++;
      most = Math.max(most, waiting);
      await new Promise((r) => setTimeout(r, 3));
      waiting--;
      return [];
    };
    // The first pass is for a poem edited after the pause: it is no longer alive midway.
    let firstAlive = true;
    const first = correct(
      'a b c d e f g h i j k l',
      c,
      lookup,
      () => {},
      () => firstAlive,
    );
    await new Promise((r) => setTimeout(r, 1));
    firstAlive = false;
    const second = correct('m n o p q r s t u v w x', c, lookup, () => {});
    const [a, b] = await Promise.all([first, second]);
    expect(most).toBe(4);
    // The stale pass sent only what it had sent before it stopped; the live one finished.
    expect(a.asked).toBeLessThanOrEqual(4);
    expect(b.asked).toBe(13);
    expect(c.inFlight).toBe(0);
    expect(c.waiting).toEqual([]);
  });

  test('EX-3 a new sitting at every bible switch: A, B, then A again has no typed lines', () => {
    startSoundSitting('a');
    keepTyped('a', 'The cat sat on the mat');
    keepSource('a', 'CH1');
    startSoundSitting('b');
    expect(soundSitting('b').typed).toBe('');
    startSoundSitting('a');
    expect(soundSitting('a').typed).toBe('');
    expect(soundSitting('a').source).toBe('');
  });
});
