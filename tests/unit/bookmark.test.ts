import { describe, expect, test } from 'vitest';
import { bookmarkAge, bookmarkSentence } from '../../src/shared/domain/bookmark';
import type { BookmarkInput } from '../../src/shared/domain/bookmark';
import { readFixture } from '../helpers/loadFixture';

const fixture = readFixture();
const characters = fixture.characters!;
const chapters = fixture.chapters!;

/** The fixture strand as the desk reads it: its year, point of view and characters present. */
function strandInput(strandId: string, moments: BookmarkInput['moments'] = []): BookmarkInput {
  for (const ch of chapters) {
    for (const s of ch.strands as Record<string, unknown>[]) {
      if (s.id !== strandId) continue;
      return {
        year: s.startYear as number,
        chapterTitle: ch.title as string,
        povId: (s.povCharacterId as string) ?? null,
        presentIds: s.characterIds as string[],
        characters,
        moments,
      };
    }
  }
  throw new Error(`No strand ${strandId} in the fixture.`);
}

const moment = (id: string, characterId: string, year: number, extra = {}) => ({
  _id: id,
  title: `Moment ${id}`,
  characterId,
  year,
  ...extra,
});

describe('DS-9 the bookmark sentence', () => {
  test('DS-9 with a chapter the point of view leads and the other present with the most moments follows', () => {
    // CH6 The Letter, 2045: Iris (born 2031) and Daniel (born 1985); only Daniel has moments.
    expect(
      bookmarkSentence(
        strandInput('CH6-present', [moment('m1', 'H3', 2040), moment('m2', 'H3', 2044)]),
      ),
    ).toBe('You were writing The Letter. It is 2045; Iris Hale-Zhou is 14 and Daniel Hale is 60.');
  });

  test('DS-9 the other is the one with the most moments at or before the story year, not after', () => {
    // CH2 present, 2045: Daniel's point of view, with Zhou Lan and Iris present.
    const moments = [
      moment('a', 'Z3', 2030),
      moment('b', 'H5', 2040),
      moment('c', 'H5', 2041),
      // After the story year: never counted.
      moment('d', 'Z3', 2046),
      moment('e', 'Z3', 2050),
      moment('f', 'Z3', 2060),
      // In the trash: never counted.
      moment('g', 'Z3', 2031, { deletedAt: '2026-12-01T00:00:00.000Z' }),
      moment('h', 'Z3', 2032, { deletedAt: '2026-12-01T00:00:00.000Z' }),
    ];
    expect(bookmarkSentence(strandInput('CH2-present', moments))).toBe(
      'You were writing Two Kitchens. It is 2045; Daniel Hale is 60 and Iris Hale-Zhou is 14.',
    );
  });

  test('DS-9 with no moments the other is the second character present', () => {
    expect(bookmarkSentence(strandInput('CH2-present'))).toBe(
      'You were writing Two Kitchens. It is 2045; Daniel Hale is 60 and Zhou Lan is 57.',
    );
    // A tie goes to the earlier in the scene's order.
    expect(
      bookmarkSentence(
        strandInput('CH2-present', [moment('a', 'Z3', 2040), moment('b', 'H5', 2040)]),
      ),
    ).toBe('You were writing Two Kitchens. It is 2045; Daniel Hale is 60 and Zhou Lan is 57.');
  });

  test('DS-9 unborn, dead and unknown ages say so in words', () => {
    // CH1 2075: Iris, Noor (born 2058) and the Archivist (birth unknown).
    expect(bookmarkSentence(strandInput('CH1-present'))).toBe(
      "You were writing The Archivist's Door. It is 2075; Iris Hale-Zhou is 44 and Noor Zhou is 17.",
    );
    expect(bookmarkSentence(strandInput('CH1-present', [moment('a', 'U1', 2070)]))).toBe(
      "You were writing The Archivist's Door. It is 2075; Iris Hale-Zhou is 44 and The Archivist is of unknown age.",
    );
    // CH4 2032, Margaret's point of view: Peter died in 2030, Ruth is 42.
    expect(bookmarkSentence(strandInput('CH4-present', [moment('a', 'H2', 2029)]))).toBe(
      'You were writing After the Funeral. It is 2032; Margaret Hale is 74 and Peter Hale is dead since 2030.',
    );
    // CH8 2085 moved back to 2050: Noor is not yet born.
    expect(bookmarkSentence({ ...strandInput('CH8-present'), year: 2050 })).toBe(
      'You were writing Noor. It is 2050; Noor Zhou is not yet born and Iris Hale-Zhou is 19.',
    );
  });

  test('DS-9 TL-4 a character in the year of death is alive at their age', () => {
    expect(bookmarkAge({ state: 'alive', age: 83, dyingThisYear: true })).toBe('83');
    // Margaret dies in 2041: in CH5 (2040) she is 82; in 2041 still 83.
    expect(
      bookmarkSentence({
        ...strandInput('CH5-present'),
        year: 2041,
        povId: 'H1',
      }),
    ).toBe('You were writing Candles. It is 2041; Margaret Hale is 83 and Ruth Hale is 51.');
  });

  test('DS-9 with no one else present only the point of view is named', () => {
    expect(bookmarkSentence({ ...strandInput('CH6-present'), presentIds: ['H5'] })).toBe(
      'You were writing The Letter. It is 2045; Iris Hale-Zhou is 14.',
    );
    expect(bookmarkSentence({ ...strandInput('CH6-present'), presentIds: [] })).toBe(
      'You were writing The Letter. It is 2045; Iris Hale-Zhou is 14.',
    );
  });

  test('DS-9 with no point of view the two present with the most moments are named', () => {
    expect(
      bookmarkSentence({
        ...strandInput('CH2-present', [moment('a', 'H5', 2040)]),
        povId: null,
      }),
    ).toBe(
      'You were writing Two Kitchens. It is 2045; Iris Hale-Zhou is 14 and Daniel Hale is 60.',
    );
    expect(bookmarkSentence({ ...strandInput('CH2-present'), povId: null, presentIds: [] })).toBe(
      'You were writing Two Kitchens. It is 2045.',
    );
  });

  test('DS-9 with no chapter picked the two characters with the most recent moments are named', () => {
    const none = (moments: BookmarkInput['moments'], year = 2045): BookmarkInput => ({
      year,
      chapterTitle: null,
      povId: null,
      presentIds: [],
      characters,
      moments,
    });
    // The fixture's own moments: Zhou Lan in 2027, Margaret in 2028; Iris's 2060 is after the year.
    expect(bookmarkSentence(none(fixture.moments!))).toBe(
      'No chapter picked. It is 2045; Margaret Hale is dead since 2041 and Zhou Lan is 57.',
    );
    expect(bookmarkSentence(none(fixture.moments!, 2065))).toBe(
      'No chapter picked. It is 2065; Iris Hale-Zhou is 34 and Margaret Hale is dead since 2041.',
    );
    expect(bookmarkSentence(none([]))).toBe('No chapter picked. It is 2045.');
    expect(bookmarkSentence(none([moment('a', 'Z4', 2044)]))).toBe(
      'No chapter picked. It is 2045; Zhou Jun is 52.',
    );
  });

  test('DS-9 an untitled chapter is named as one, and no em dash is ever written', () => {
    const s = bookmarkSentence({ ...strandInput('CH6-present'), chapterTitle: '  ' });
    expect(s).toBe(
      'You were writing an untitled chapter. It is 2045; Iris Hale-Zhou is 14 and Daniel Hale is 60.',
    );
    expect(s).not.toContain(String.fromCharCode(0x2014));
  });
});
