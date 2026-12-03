import { describe, expect, test } from 'vitest';
import { countLine, estimateSyllables, wordsOf } from '../../src/shared/domain/sound/syllables';

/**
 * Known counts: the first pronunciation Merriam-Webster gives for each word
 * (merriam-webster.com), counted by its vowel sounds. Not from Datamuse.
 */
const KNOWN: [string, number][] = [
  ['the', 1],
  ['cat', 1],
  ['day', 1],
  ['shade', 1],
  ['thee', 1],
  ['yes', 1],
  ['queen', 1],
  ['here', 1],
  ['moves', 1],
  ['walked', 1],
  ['played', 1],
  ['clothes', 1],
  ['fire', 1],
  ['hour', 1],
  ['wishes', 2],
  ['buzzes', 2],
  ['judges', 2],
  ['places', 2],
  ['horses', 2],
  ['wanted', 2],
  ['needed', 2],
  ['naked', 2],
  ['hundred', 2],
  ['troubled', 2],
  ['offered', 2],
  ['table', 2],
  ['tables', 2],
  ['little', 2],
  ['simple', 2],
  ['acre', 2],
  ['people', 2],
  ['every', 2],
  ['poem', 2],
  ['poet', 2],
  ['quiet', 2],
  ['science', 2],
  ['being', 2],
  ['seeing', 2],
  ['evening', 2],
  ['going', 2],
  ['flying', 2],
  ['player', 2],
  ['beyond', 2],
  ['yellow', 2],
  ['summer', 2],
  ['lovely', 2],
  ['careful', 2],
  ['movement', 2],
  ['nation', 2],
  ['precious', 2],
  ['anxious', 2],
  ['million', 2],
  ['union', 2],
  ['lion', 2],
  ['prism', 2],
  ['prisms', 2],
  ['chasms', 2],
  ['rhythms', 2],
  ['creates', 2],
  ['beings', 2],
  ['evenings', 2],
  ['fires', 1],
  ['heaven', 2],
  ['sometime', 2],
  ['something', 2],
  ['fireside', 2],
  ['therefore', 2],
  ['area', 3],
  ['idea', 3],
  ['glorious', 3],
  ['various', 3],
  ['religious', 3],
  ['radio', 3],
  ['piano', 3],
  ['studio', 3],
  ['medium', 3],
  ['opinion', 3],
  ['beautiful', 3],
  ['completely', 3],
  ['element', 3],
  ['understand', 3],
  ['eternal', 3],
  ['quietly', 3],
  ['creating', 3],
  ['sciences', 3],
  ['harmonious', 4],
  ['communication', 5],
];

describe('EX-3 the syllable estimate', () => {
  test('EX-3 the estimate matches the dictionary count for over seventy common words', () => {
    expect(KNOWN.length).toBeGreaterThanOrEqual(40);
    const wrong = KNOWN.filter(([w, n]) => estimateSyllables(w) !== n).map(
      ([w, n]) => `${w}: ${estimateSyllables(w)} for ${n}`,
    );
    expect(wrong).toEqual([]);
  });

  test('EX-3 the estimate ignores case, punctuation and apostrophes inside a word', () => {
    expect(estimateSyllables('Wanted!')).toBe(2);
    expect(estimateSyllables("don't")).toBe(1);
    expect(estimateSyllables('summer’s')).toBe(2);
  });

  test('EX-3 a word with letters counts at least 1 and a word without letters counts 0', () => {
    expect(estimateSyllables('b')).toBe(1);
    expect(estimateSyllables('hmm')).toBe(1);
    expect(estimateSyllables('be')).toBe(1);
    expect(estimateSyllables('')).toBe(0);
    expect(estimateSyllables('1984')).toBe(0);
    expect(estimateSyllables('***')).toBe(0);
  });

  test('EX-3 a line of iambic pentameter counts 10', () => {
    expect(countLine("Shall I compare thee to a summer's day?")).toBe(10);
    expect(countLine('When in eternal lines to time thou grow’st:')).toBe(10);
  });

  test('EX-3 the words of a line keep inner apostrophes and split at hyphens and dashes', () => {
    expect(wordsOf('  Rough winds do shake the darling-buds, o’er May!')).toEqual([
      'Rough',
      'winds',
      'do',
      'shake',
      'the',
      'darling',
      'buds',
      "o'er",
      'May',
    ]);
    expect(wordsOf('* * *')).toEqual([]);
    expect(countLine('')).toBe(0);
  });
});
