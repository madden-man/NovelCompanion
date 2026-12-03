/**
 * EX-3: the scan of a poem for the Sound tab: per line a syllable count and an
 * end rhyme letter, per stanza its counts and pattern. Pure, no I/O. The
 * Datamuse answers come in through `opts` (looked up and cached by the
 * renderer); where they are silent the pure estimates stand.
 */
import { sameRhyme, rhymeScheme } from './rhyme';
import { estimateSyllables, wordsOf } from './syllables';

export interface ScanLine {
  /** The line as typed, without its line break. */
  text: string;
  /** The line's syllable count; null for a blank line. */
  syllables: number | null;
  /** True when any word's count is the pure estimate rather than a lookup. */
  estimated: boolean;
  /** The end rhyme letter (A, B, ... AA); '' for a blank line or a line with no words. */
  letter: string;
  /** True for a line that is empty or whitespace only: it separates stanzas. */
  blank: boolean;
}

export interface ScanStanza {
  /** The first and last line of the stanza, as indexes into `lines` (from 0, both inclusive). */
  from: number;
  to: number;
  /** The lines' syllable counts joined by spaces: "10 10 10 10". */
  counts: string;
  /** The lines' letters joined: "ABAB". A line with no words shows as "-". */
  pattern: string;
}

export interface Scan {
  lines: ScanLine[];
  stanzas: ScanStanza[];
}

export interface ScanOptions {
  /** A known count for a lower-cased word, or null when there is none (offline, not looked up yet). */
  syllables?: (word: string) => number | null;
  /** Whether two lower-cased end words rhyme, or null when unknown; null falls back to the rhyme parts. */
  rhymes?: (a: string, b: string) => boolean | null;
}

/** The end word of a line: its last word, punctuation stripped, lower-cased; '' when it has none. */
export function endWord(line: string): string {
  const words = wordsOf(line);
  return (words[words.length - 1] ?? '').toLowerCase();
}

/**
 * EX-3: scan a poem's raw text. The text is split on line breaks here (\n,
 * \r\n or a lone \r), not
 * with `manuscriptLines` (`continuity/lines.ts` through `manuscript.ts`),
 * because that drops blank lines and the blank lines are what separate the
 * stanzas. One rhyme scheme covers the whole poem, so a rhyme across stanzas
 * keeps its letter.
 */
export function scanPoem(text: string, opts: ScanOptions = {}): Scan {
  const raw = text.split(/\r\n|\r|\n/);
  const blank = raw.map((l) => l.trim() === '');

  const lines: ScanLine[] = raw.map((t, i) => {
    if (blank[i]) return { text: t, syllables: null, estimated: false, letter: '', blank: true };
    let count = 0;
    let estimated = false;
    for (const w of wordsOf(t)) {
      const known = opts.syllables?.(w.toLowerCase());
      if (typeof known === 'number' && Number.isFinite(known) && known >= 0) count += known;
      else {
        count += estimateSyllables(w);
        estimated = true;
      }
    }
    return { text: t, syllables: count, estimated, letter: '', blank: false };
  });

  const same = (a: string, b: string): boolean => opts.rhymes?.(a, b) ?? sameRhyme(a, b);
  const letters = rhymeScheme(
    raw.map((t, i) => (blank[i] ? '' : endWord(t))),
    same,
  );
  lines.forEach((l, i) => (l.letter = letters[i] ?? ''));

  const stanzas: ScanStanza[] = [];
  let from = -1;
  const close = (to: number): void => {
    const run = lines.slice(from, to + 1);
    stanzas.push({
      from,
      to,
      counts: run.map((l) => String(l.syllables)).join(' '),
      pattern: run.map((l) => l.letter || '-').join(''),
    });
    from = -1;
  };
  lines.forEach((l, i) => {
    if (l.blank) {
      if (from >= 0) close(i - 1);
    } else if (from < 0) from = i;
  });
  if (from >= 0) close(lines.length - 1);

  return { lines, stanzas };
}
