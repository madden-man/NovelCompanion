/**
 * EX-3: the Datamuse corrections for the Sound tab's scan. After the pure
 * scan shows, every distinct word not yet answered in the sitting is looked
 * up once for its syllable count (`syllables`, `md=s`) and every distinct end
 * word for its perfect rhymes (`rhymes`, `rel_rhy`); the answers go into the
 * sitting's caches and the scan reads them through `scanOptions`. No React,
 * no IPC: the lookup is handed in, so the unit tests drive it.
 */
import { endWord } from '../../../../shared/domain/sound/scan';
import type { ScanOptions } from '../../../../shared/domain/sound/scan';
import { wordsOf } from '../../../../shared/domain/sound/syllables';
import type { WordResult } from '../../../../shared/domain/words';

export type SoundKind = 'syllables' | 'rhymes';
export type SoundLookup = (kind: SoundKind, word: string) => Promise<WordResult[]>;

export interface SoundCaches {
  /** A Datamuse count per lower-cased word; null when Datamuse had none (asked, never again). */
  syllables: Map<string, number | null>;
  /** The lower-cased perfect rhymes Datamuse gave per lower-cased end word. */
  rhymes: Map<string, Set<string>>;
  /** Lookups on their way, `kind:word`, so two scans never ask the same thing at once. */
  pending: Set<string>;
  /** How many lookups wait on Datamuse now, over every pass: never more than `MAX_IN_FLIGHT`. */
  inFlight: number;
  /** Workers of any pass waiting for a lookup to come back before they send theirs. */
  waiting: (() => void)[];
}

/** At most this many lookups wait on Datamuse at once. */
export const MAX_IN_FLIGHT = 4;

/** The longest word `words.lookup` takes. */
const MAX_WORD = 80;

/**
 * The scan's view of the caches. `rhymes` says true when either word's set
 * holds the other and null otherwise, never false: `rel_rhy` is capped at 40
 * results, so a missing word proves nothing and the rhyme parts decide.
 */
export function scanOptions(c: SoundCaches): ScanOptions {
  return {
    syllables: (w) => c.syllables.get(w) ?? null,
    rhymes: (a, b) => (c.rhymes.get(a)?.has(b) || c.rhymes.get(b)?.has(a) ? true : null),
  };
}

/**
 * What the text still needs from Datamuse: each end word's rhymes first (they
 * bring the rhyming words' counts too), then each distinct word's count.
 */
export function wantedLookups(text: string, c: SoundCaches): { kind: SoundKind; word: string }[] {
  const lines = text.split(/\r\n|\r|\n/);
  const words = new Set<string>();
  const ends = new Set<string>();
  for (const line of lines) {
    for (const w of wordsOf(line)) words.add(w.toLowerCase());
    const end = endWord(line);
    if (end) ends.add(end);
  }
  const fits = (w: string) => w.length > 0 && w.length <= MAX_WORD;
  return [
    ...[...ends]
      .filter((w) => fits(w) && !c.rhymes.has(w))
      .map((word) => ({ kind: 'rhymes' as const, word })),
    ...[...words]
      .filter((w) => fits(w) && !c.syllables.has(w))
      .map((word) => ({ kind: 'syllables' as const, word })),
  ];
}

/** One answer into the caches. */
function keep(c: SoundCaches, kind: SoundKind, word: string, results: WordResult[]): void {
  if (kind === 'syllables') {
    // `sp` also gives similar spellings: only the asked word's own count counts.
    const first = results[0];
    c.syllables.set(
      word,
      first && first.word.toLowerCase() === word && first.syllables !== null
        ? first.syllables
        : null,
    );
    return;
  }
  const rhymes = new Set<string>();
  for (const r of results) {
    const w = r.word.toLowerCase();
    rhymes.add(w);
    // The rhymes come with their counts (`md=ps`): one-word ones answer those words too.
    if (r.syllables !== null && !/\s/.test(w) && (c.syllables.get(w) ?? null) === null) {
      c.syllables.set(w, r.syllables);
    }
  }
  c.rhymes.set(word, rhymes);
}

export interface CorrectionResult {
  /** How many lookups this pass sent. */
  asked: number;
  /** The first failure, after which the pass sent nothing more; null when none failed. */
  error: unknown;
}

/** Wait for a free place among the `MAX_IN_FLIGHT`, shared by every pass over these caches. */
async function takeSlot(c: SoundCaches): Promise<void> {
  while (c.inFlight >= MAX_IN_FLIGHT) await new Promise<void>((go) => c.waiting.push(go));
  c.inFlight++;
}

function freeSlot(c: SoundCaches): void {
  c.inFlight--;
  c.waiting.shift()?.();
}

/**
 * Ask Datamuse what `text` still needs, at most `MAX_IN_FLIGHT` at a time
 * over every pass on the same caches, calling `onAnswer` after each answer
 * is kept. After the first failure nothing more is sent, and the failed
 * word stays out of the cache so a later pass asks it again. Once `alive`
 * says false (the text changed, the screen closed) the pass sends nothing
 * more.
 */
export async function correct(
  text: string,
  c: SoundCaches,
  lookup: SoundLookup,
  onAnswer: () => void,
  alive: () => boolean = () => true,
): Promise<CorrectionResult> {
  const tasks = wantedLookups(text, c);
  let next = 0;
  let asked = 0;
  let error: unknown = null;
  let failed = false;
  const worker = async (): Promise<void> => {
    while (!failed && alive() && next < tasks.length) {
      const task = tasks[next++];
      if (!task) break;
      const key = `${task.kind}:${task.word}`;
      const held = task.kind === 'syllables' ? c.syllables : c.rhymes;
      // A rhyme answer may have given the count meanwhile, or another pass is asking.
      const done = () => held.has(task.word) || c.pending.has(key);
      if (done()) continue;
      await takeSlot(c);
      if (failed || !alive() || done()) {
        freeSlot(c);
        if (failed || !alive()) break;
        continue;
      }
      c.pending.add(key);
      asked++;
      try {
        keep(c, task.kind, task.word, await lookup(task.kind, task.word));
        onAnswer();
      } catch (e) {
        if (!failed) error = e;
        failed = true;
      } finally {
        c.pending.delete(key);
        freeSlot(c);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_IN_FLIGHT, tasks.length) }, worker));
  return { asked, error };
}
