/**
 * DS-9: the bookmark sentence at the head of the desk, one plain sentence that
 * says the chapter being written, the story year and who is how old:
 * "You were writing The Letter. It is 2045; Iris Hale-Zhou is 14 and Daniel Hale is 60."
 *
 * With a chapter, the point of view leads and the other is the character
 * present (not the point of view) with the most moments at or before the story
 * year, else the first of them in the scene's order (the second character
 * present when the point of view is first). With no one else present only the
 * point of view is named. With no chapter picked, the sentence names the two
 * characters whose latest moment at or before the story year is the most recent.
 * Ages are `TL-3` and `TL-4` ages through `stateIn`.
 */
import type { LifeState } from './ages';
import type { Doc } from './paths';
import { characterName, stateIn } from './timeline';

export interface BookmarkInput {
  /** The story year. */
  year: number;
  /** The title of the chapter being written; null when no chapter is picked. */
  chapterTitle: string | null;
  /** The strand's point of view, if it has one. */
  povId: string | null;
  /** The characters present in the scene, in the scene's order; the point of view may be among them. */
  presentIds: readonly string[];
  characters: readonly Doc[];
  moments: readonly Doc[];
}

/** An age as the bookmark says it: "14", "not yet born", "dead since 2030", "of unknown age". */
export function bookmarkAge(s: LifeState): string {
  switch (s.state) {
    case 'alive':
      return String(s.age);
    case 'unborn':
      return 'not yet born';
    case 'dead':
      return `dead since ${s.deathYear}`;
    case 'unknown':
      return 'of unknown age';
  }
}

/**
 * EX-1: the age a person chip shows at the story year. Alive gives the number;
 * not yet born gives "born 2049"; dead gives "died 2061"; no birth year gives
 * "age unknown" with `warn`, which draws a warning dot before the words (D5).
 */
export function chipAge(s: LifeState): { text: string; warn: boolean } {
  switch (s.state) {
    case 'alive':
      return { text: String(s.age), warn: false };
    case 'unborn':
      return { text: `born ${s.birthYear}`, warn: false };
    case 'dead':
      return { text: `died ${s.deathYear}`, warn: false };
    case 'unknown':
      return { text: 'age unknown', warn: true };
  }
}

const live = (d: Doc) => !d.deletedAt;
/** Locale-independent order, so the same bible says the same sentence on every machine. */
const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Each character's moments at or before the year: how many, and the latest year. */
function momentsUpTo(
  moments: readonly Doc[],
  year: number,
): Map<string, { n: number; last: number }> {
  const out = new Map<string, { n: number; last: number }>();
  for (const m of moments) {
    if (!live(m) || typeof m.characterId !== 'string') continue;
    if (typeof m.year !== 'number' || m.year > year) continue;
    const was = out.get(m.characterId);
    out.set(m.characterId, {
      n: (was?.n ?? 0) + 1,
      last: Math.max(was?.last ?? m.year, m.year),
    });
  }
  return out;
}

/** The one with the most moments up to the year; the first in order on a tie or when none has any. */
function mostMoments(ids: readonly string[], counts: Map<string, { n: number }>): string | null {
  let best: string | null = null;
  let most = -1;
  for (const id of ids) {
    const n = counts.get(id)?.n ?? 0;
    if (n > most) {
      best = id;
      most = n;
    }
  }
  return best;
}

/** DS-9: the bookmark sentence for the desk and the lectern. */
export function bookmarkSentence(input: BookmarkInput): string {
  const byId = new Map(input.characters.filter(live).map((c) => [String(c._id), c]));
  const counts = momentsUpTo(input.moments, input.year);
  let people: string[];
  if (input.chapterTitle !== null) {
    const present = [...new Set(input.presentIds)].filter((id) => byId.has(id));
    const pov = input.povId && byId.has(input.povId) ? input.povId : null;
    const lead = pov ?? mostMoments(present, counts);
    const other = mostMoments(
      present.filter((id) => id !== lead),
      counts,
    );
    people = [lead, other].filter((id): id is string => id !== null);
  } else {
    people = [...counts]
      .filter(([id]) => byId.has(id))
      .sort(
        ([a, x], [b, y]) =>
          y.last - x.last ||
          y.n - x.n ||
          byCode(characterName(byId.get(a)), characterName(byId.get(b))),
      )
      .slice(0, 2)
      .map(([id]) => id);
  }
  const said = people.flatMap((id) => {
    const c = byId.get(id);
    return c ? [`${characterName(c)} is ${bookmarkAge(stateIn(c, input.year))}`] : [];
  });
  const head =
    input.chapterTitle === null
      ? 'No chapter picked.'
      : `You were writing ${input.chapterTitle.trim() || 'an untitled chapter'}.`;
  return `${head} It is ${input.year}${said.length ? `; ${said.join(' and ')}` : ''}.`;
}
