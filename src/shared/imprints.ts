/**
 * A59 (DS-3, DS-5): the three imprints a bible can wear, what each is called
 * with its room (`docs/design/DESIGN.md`, Imprints), and the rail's
 * vocabulary in each. The desk and the phone read this one table.
 */

export const IMPRINTS = ['saga', 'fantasy', 'poetry'] as const;
export type Imprint = (typeof IMPRINTS)[number];

/** A new bible's imprint, and the one a bible made before A59 reads. */
export const DEFAULT_IMPRINT: Imprint = 'saga';

export const IMPRINT_INFO: Record<Imprint, { name: string; room: string }> = {
  saga: {
    name: 'Family saga',
    room: 'A kitchen table with the photo album open; at night the same kitchen with one lamp.',
  },
  fantasy: {
    name: 'Fantasy',
    room: 'The map room of an old library, vellum and sealing wax; at night, indigo and a lantern.',
  },
  poetry: {
    name: 'Poetry',
    room: 'A desk by a cold window, rag paper and a wide margin; at night, slate and a reading light.',
  },
};

/** The screens on the rail, Desk first, in rail order. */
export const RAIL_SCREENS = [
  'desk',
  'characters',
  'tree',
  'outline',
  'timeline',
  'backstory',
  'continuity',
  'questions',
  'culture',
  'words',
] as const;
export type RailScreen = (typeof RAIL_SCREENS)[number];

/** DS-5: what the rail calls each screen in each imprint. */
export const RAIL_VOCABULARY: Record<Imprint, Record<RailScreen, string>> = {
  saga: {
    desk: 'Desk',
    characters: 'Characters',
    tree: 'Family tree',
    outline: 'Outline',
    timeline: 'World events',
    backstory: 'Backstory',
    continuity: 'Continuity',
    questions: 'Questions',
    culture: 'Cultural data',
    words: 'Writing tools',
  },
  fantasy: {
    desk: 'Desk',
    characters: 'Characters',
    tree: 'Houses',
    outline: 'Outline',
    timeline: 'Chronicle',
    backstory: 'Backstory',
    continuity: 'Continuity',
    questions: 'Questions',
    culture: 'Peoples and places',
    words: 'Lexicon',
  },
  poetry: {
    desk: 'Desk',
    characters: 'Voices',
    tree: 'Kin',
    outline: 'Manuscript',
    timeline: 'World',
    backstory: 'Before',
    continuity: 'Continuity',
    questions: 'Questions',
    culture: 'Images',
    words: 'Sound',
  },
};

/** True for one of the three imprints. */
export function isImprint(value: unknown): value is Imprint {
  return typeof value === 'string' && (IMPRINTS as readonly string[]).includes(value);
}

/**
 * DS-5: the rail name of a screen. Plain names, or no imprint, give the
 * Family saga names.
 */
export function railName(
  screen: RailScreen,
  imprint: Imprint | null | undefined,
  plainNames: boolean,
): string {
  const words = plainNames || !imprint ? RAIL_VOCABULARY.saga : RAIL_VOCABULARY[imprint];
  return words[screen];
}
