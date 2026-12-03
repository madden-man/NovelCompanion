/**
 * EX-3: what the Sound tab keeps for a sitting, in memory only: the typed
 * lines (stored nowhere), the poem picked, and the Datamuse answers. A
 * sitting ends at a bible switch (EX-2): the workspace calls
 * `startSoundSitting` each time a bible's frame mounts, so the lines and the
 * poem picked are gone after any switch, even back to the same bible.
 */
import type { SoundCaches } from './soundLookups';

export interface SoundSitting extends SoundCaches {
  bible: string | null;
  /** The lines typed into the box. */
  typed: string;
  /** The chapter picked as the poem, or '' for the typed lines. */
  source: string;
}

const fresh = (bible: string | null): SoundSitting => ({
  bible,
  typed: '',
  source: '',
  syllables: new Map(),
  rhymes: new Map(),
  pending: new Set(),
  inFlight: 0,
  waiting: [],
});

let sitting: SoundSitting = fresh(null);

/** A new sitting for the bible just opened: empty lines, no poem picked, no answers kept. */
export function startSoundSitting(bible: string | null): SoundSitting {
  sitting = fresh(bible);
  return sitting;
}

/** The sitting of this bible; another bible than the last one starts a new one. */
export function soundSitting(bible: string | null): SoundSitting {
  if (sitting.bible !== bible) sitting = fresh(bible);
  return sitting;
}

/** Keep the typed lines for the rest of this bible's sitting. */
export function keepTyped(bible: string | null, typed: string): void {
  soundSitting(bible).typed = typed;
}

/** Keep the poem picked ('' for the typed lines) for the rest of this bible's sitting. */
export function keepSource(bible: string | null, source: string): void {
  soundSitting(bible).source = source;
}
