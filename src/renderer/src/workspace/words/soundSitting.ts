/**
 * EX-3: what the Sound tab keeps for a sitting, in memory only: the typed
 * lines (stored nowhere), the poem picked, and the Datamuse answers. A
 * different bible starts a new sitting, so a bible switch clears it all.
 */
export interface SoundSitting {
  bible: string | null;
  /** The lines typed into the box. */
  typed: string;
  /** The chapter picked as the poem, or '' for the typed lines. */
  source: string;
  /** A Datamuse count per lower-cased word; null when Datamuse had none. */
  syllables: Map<string, number | null>;
  /** The lower-cased perfect rhymes Datamuse gave per lower-cased end word. */
  rhymes: Map<string, Set<string>>;
}

const fresh = (bible: string | null): SoundSitting => ({
  bible,
  typed: '',
  source: '',
  syllables: new Map(),
  rhymes: new Map(),
});

let sitting: SoundSitting = fresh(null);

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
