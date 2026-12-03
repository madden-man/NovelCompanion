import { describe, expect, test } from 'vitest';
import { endWord, scanPoem } from '../../src/shared/domain/sound/scan';

/** Sonnet 18, its first two quatrains as two stanzas, with a blank line kept at the end. */
const POEM = [
  "Shall I compare thee to a summer's day?",
  'Thou art more lovely and more temperate:',
  'Rough winds do shake the darling buds of May,',
  "And summer's lease hath all too short a date;",
  '   ',
  'Sometime too hot the eye of heaven shines,',
  "And often is his gold complexion dimm'd;",
  'And every fair from fair sometime declines,',
  "By chance or nature's changing course untrimm'd;",
  '',
].join('\n');

describe('EX-3 the scan of a poem', () => {
  test('EX-3 a two-stanza poem gives its lines, stanzas, counts and patterns', () => {
    const scan = scanPoem(POEM);
    expect(scan.lines).toHaveLength(10);
    expect(scan.lines.map((l) => l.letter)).toEqual([
      'A',
      'B',
      'A',
      'B',
      '',
      'C',
      'D',
      'C',
      'D',
      '',
    ]);
    expect(scan.lines[4]).toEqual({
      text: '   ',
      syllables: null,
      estimated: false,
      letter: '',
      blank: true,
    });
    expect(scan.lines[0]).toEqual({
      text: "Shall I compare thee to a summer's day?",
      syllables: 10,
      estimated: true,
      letter: 'A',
      blank: false,
    });
    expect(scan.lines.filter((l) => !l.blank).every((l) => l.estimated)).toBe(true);
    expect(scan.stanzas.map(({ from, to, pattern }) => ({ from, to, pattern }))).toEqual([
      { from: 0, to: 3, pattern: 'ABAB' },
      { from: 5, to: 8, pattern: 'CDCD' },
    ]);
    expect(scan.stanzas.map((s) => s.counts)).toEqual(['10 10 10 10', '10 10 10 10']);
  });

  test('EX-3 a rhyme across stanzas keeps its letter and windows line breaks are read', () => {
    const scan = scanPoem('The rain\r\nfell down\r\n\r\nagain\r\nin town');
    expect(scan.stanzas.map((s) => s.pattern)).toEqual(['AB', 'AB']);
    expect(scan.lines[0]!.text).toBe('The rain');
    expect(scanPoem('The rain\rfell down').lines.map((l) => l.text)).toEqual([
      'The rain',
      'fell down',
    ]);
    expect(scanPoem('').lines).toEqual([
      { text: '', syllables: null, estimated: false, letter: '', blank: true },
    ]);
    expect(scanPoem('').stanzas).toEqual([]);
  });

  test('EX-3 a line with no words counts 0 and shows as a dash in its pattern', () => {
    const scan = scanPoem('one line\n* * *\nfine line');
    expect(scan.lines[1]).toMatchObject({ syllables: 0, letter: '', blank: false });
    expect(scan.stanzas).toEqual([{ from: 0, to: 2, counts: '2 0 2', pattern: 'A-A' }]);
  });

  test('EX-3 a looked-up syllable count overrides one word and clears estimated for that line only', () => {
    const asked: string[] = [];
    const known: Record<string, number> = { temperate: 3 };
    const lookups = {
      syllables: (w: string): number | null => {
        asked.push(w);
        return known[w] ?? null;
      },
    };
    const plain = scanPoem('Thou art more temperate\nand more', lookups);
    expect(plain.lines.map((l) => l.estimated)).toEqual([true, true]);

    // Every word of line 1 known: only line 1 stops being an estimate.
    Object.assign(known, { thou: 1, art: 1, more: 4 });
    const looked = scanPoem('Thou art more temperate\nand often', lookups);
    expect(looked.lines.map((l) => l.estimated)).toEqual([false, true]);
    expect(looked.lines[0]!.syllables).toBe(1 + 1 + 4 + 3);
    expect(asked).toContain('thou');
    expect(asked.every((w) => w === w.toLowerCase())).toBe(true);
  });

  test('EX-3 a rhymes answer joins two lines the estimate kept apart, and null falls back to the estimate', () => {
    const poem = 'I gave my love\nand made my move\nunder the sky\nthat rose so high';
    expect(scanPoem(poem).lines.map((l) => l.letter)).toEqual(['A', 'B', 'C', 'C']);
    const pairs: [string, string][] = [];
    const rhymes = (a: string, b: string): boolean | null => {
      pairs.push([a, b]);
      return (a === 'love' && b === 'move') || (a === 'move' && b === 'love') ? true : null;
    };
    expect(scanPoem(poem, { rhymes }).lines.map((l) => l.letter)).toEqual(['A', 'A', 'B', 'B']);
    expect(pairs).toContainEqual(['love', 'move']);
    // A false answer keeps apart what the spelling joins.
    const never = (): boolean => false;
    expect(scanPoem(poem, { rhymes: never }).lines.map((l) => l.letter)).toEqual([
      'A',
      'B',
      'C',
      'D',
    ]);
  });

  test('EX-3 the end word is the last word, punctuation stripped, lower-cased', () => {
    expect(endWord("By chance or nature's changing course UNTRIMM'D;")).toBe("untrimm'd");
    expect(endWord('  ...  ')).toBe('');
  });
});
