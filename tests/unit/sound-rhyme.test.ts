import { describe, expect, test } from 'vitest';
import {
  rhymePart,
  rhymeScheme,
  sameRhyme,
  schemeLetter,
} from '../../src/shared/domain/sound/rhyme';

/** Shakespeare, sonnet 18, the end word of each of its 14 lines. */
const SONNET_18 = [
  'day',
  'temperate',
  'May',
  'date',
  'shines',
  "dimm'd",
  'declines',
  "untrimm'd",
  'fade',
  'ow’st',
  'shade',
  'grow’st',
  'see',
  'thee',
];

/** Edward Lear, "There was an Old Man with a beard". */
const LIMERICK = ['beard', 'feared', 'hen', 'wren', 'beard'];

describe('EX-3 rhyme parts and the rhyme scheme', () => {
  test('EX-3 sonnet 18 reads ABAB CDCD EFEF GG', () => {
    expect(rhymeScheme(SONNET_18).join('')).toBe('ABABCDCDEFEFGG');
    expect(rhymeScheme(SONNET_18)).toHaveLength(14);
  });

  test('EX-3 a limerick reads AABBA', () => {
    expect(rhymeScheme(LIMERICK).join('')).toBe('AABBA');
  });

  test('EX-3 love and move do not rhyme by spelling but do when a same test says so', () => {
    expect(rhymePart('love')).not.toBe(rhymePart('move'));
    expect(rhymeScheme(['love', 'move'])).toEqual(['A', 'B']);
    const datamuse = (a: string, b: string): boolean =>
      (a === 'love' && b === 'move') || (a === 'move' && b === 'love') || sameRhyme(a, b);
    expect(rhymeScheme(['love', 'move'], datamuse)).toEqual(['A', 'A']);
  });

  test('EX-3 the rhyme part normalises -ed, doubled consonants, the silent e, a final y, igh and ough', () => {
    expect(rhymePart('walked')).toBe('alkt');
    expect(rhymePart('moved')).toBe('oovd');
    expect(rhymePart('hoped')).toBe('Opt');
    expect(rhymePart('hopped')).toBe('opt');
    expect(rhymePart('still')).toBe('il');
    expect(rhymePart('fade')).toBe('Ad');
    expect(rhymePart('fad')).toBe('ad');
    expect(rhymePart('table')).toBe(rhymePart('able'));
    expect(rhymePart('sky')).toBe(rhymePart('high'));
    expect(rhymePart('night')).toBe(rhymePart('white'));
    expect(rhymePart('night')).not.toBe(rhymePart('bit'));
    expect(rhymePart('happy')).toBe('i');
    expect(rhymePart('though')).toBe(rhymePart('go'));
    expect(rhymePart('though')).not.toBe(rhymePart('to'));
    expect(rhymePart('rough')).toBe(rhymePart('enough'));
    expect(rhymePart('Queen')).toBe(rhymePart('seen'));
    expect(rhymePart('***')).toBe('');
  });

  test('EX-3 the same end word rhymes with itself, and an empty line gets no letter', () => {
    expect(rhymeScheme(['Rain', '', 'rain.', '  ', 'hmm', 'Hmm'])).toEqual([
      'A',
      '',
      'A',
      '',
      'B',
      'B',
    ]);
    // A same test that never says yes still joins identical words.
    expect(rhymeScheme(['day', 'DAY', 'may'], () => false)).toEqual(['A', 'A', 'B']);
  });

  test('EX-3 the pronoun I rhymes with sky and not with happy', () => {
    expect(rhymeScheme(['sky', 'I'])).toEqual(['A', 'A']);
    expect(rhymeScheme(['happy', 'I'])).toEqual(['A', 'B']);
    expect(rhymeScheme(['my', 'die', 'I'])).toEqual(['A', 'A', 'A']);
  });

  test('EX-3 me, see, sea and free share one long e', () => {
    expect(rhymeScheme(['me', 'see', 'sea', 'free'])).toEqual(['A', 'A', 'A', 'A']);
    expect(rhymeScheme(['she', 'tree', 'bed'])).toEqual(['A', 'A', 'B']);
  });

  test('EX-3 a sounded -es or -ed ending rhymes by its stem', () => {
    expect(sameRhyme('roses', 'wishes')).toBe(false);
    expect(sameRhyme('roses', 'noses')).toBe(true);
    expect(sameRhyme('wanted', 'needed')).toBe(false);
    expect(sameRhyme('planted', 'granted')).toBe(true);
    expect(sameRhyme('tables', 'cables')).toBe(true);
    expect(sameRhyme('tables', 'acres')).toBe(false);
    expect(sameRhyme('troubled', 'doubled')).toBe(true);
  });

  test('EX-3 letters go on past Z as AA, AB for a long poem', () => {
    expect([0, 1, 25, 26, 27, 51, 52, 701, 702].map(schemeLetter)).toEqual([
      'A',
      'B',
      'Z',
      'AA',
      'AB',
      'AZ',
      'BA',
      'ZZ',
      'AAA',
    ]);
    const words = Array.from({ length: 28 }, (_, i) => `w${'x'.repeat(i)}`);
    const unrhymed = rhymeScheme(words, () => false);
    expect(unrhymed.slice(24)).toEqual(['Y', 'Z', 'AA', 'AB']);
  });
});
