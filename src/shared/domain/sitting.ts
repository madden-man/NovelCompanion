/**
 * EX-2: This sitting. A sitting runs from a bible's open to its close or
 * switch; its steps are the undo history's done steps (undone steps are left
 * out). The counts say what was done to which kind of entry, the summary is
 * the line under This sitting's title, and the Last sitting line is what the
 * desk shows under the bookmark at the next open. Pure: the caller passes
 * the clock.
 */
import type { Sitting } from '../sittings';
import type { Command } from './undo';

/**
 * How many steps did what to which collection, keyed `${verb} ${collection}`
 * ("added moments"), plus `other` for steps that wrote no one entry. Kept in
 * the order each key was first counted.
 */
export type SittingCounts = Record<string, number>;

/** The key of the steps with no `touched`. */
export const OTHER = 'other';

/** The plain words for each collection's entries: one, and more than one. */
const NOUNS: Record<string, { one: string; many: string }> = {
  characters: { one: 'character', many: 'characters' },
  families: { one: 'family', many: 'families' },
  unions: { one: 'union', many: 'unions' },
  parentLinks: { one: 'parent link', many: 'parent links' },
  moments: { one: 'moment', many: 'moments' },
  chapters: { one: 'chapter', many: 'chapters' },
  parts: { one: 'part', many: 'parts' },
  worldEvents: { one: 'world event', many: 'world events' },
  eraStates: { one: 'era', many: 'eras' },
  culturalEntries: { one: 'cultural line', many: 'cultural lines' },
  places: { one: 'place', many: 'places' },
  glossaryTerms: { one: 'glossary term', many: 'glossary terms' },
  openQuestions: { one: 'question', many: 'questions' },
  notebookPages: { one: 'notebook page', many: 'notebook pages' },
  findings: { one: 'finding', many: 'findings' },
};

/** The noun for a collection, in plain words. */
export function sittingNoun(collection: string, n: number): string {
  const noun = NOUNS[collection] ?? { one: 'entry', many: 'entries' };
  return n === 1 ? noun.one : noun.many;
}

/**
 * EX-2: count the steps of a sitting. A step with `touched` but no verb counts as changed.
 * A step the phone made (`fromPhone`) is left out: the desk only claimed it.
 */
export function sittingCounts(steps: readonly Command<unknown>[]): SittingCounts {
  const out: SittingCounts = {};
  for (const step of steps) {
    if (step.fromPhone) continue;
    const key = step.touched ? `${step.verb ?? 'changed'} ${step.touched.collection}` : OTHER;
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

/**
 * The clauses of a count line, most first and the first counted first on a
 * tie: "3 moments added", "2 chapters changed", then "2 other changes".
 * Empty when nothing changed.
 */
function clauses(counts: SittingCounts): string {
  const said = Object.entries(counts)
    .filter(([key, n]) => key !== OTHER && Number.isInteger(n) && n > 0)
    .map(([key, n], i) => ({ key, n, i }))
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .map(({ key, n }) => {
      const space = key.indexOf(' ');
      const verb = space < 0 ? 'changed' : key.slice(0, space);
      const collection = space < 0 ? key : key.slice(space + 1);
      return `${n} ${sittingNoun(collection, n)} ${verb}`;
    });
  const other = counts[OTHER] ?? 0;
  if (other > 0) {
    const words = `${other} other ${other === 1 ? 'change' : 'changes'}`;
    said.push(said.length ? `and ${words}` : words);
  }
  return said.join(', ');
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const two = (n: number) => String(n).padStart(2, '0');
const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

/** EX-2: a step's time in This sitting, "13:05", in the local zone. */
export function stepTime(at: number): string {
  const d = new Date(at);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** "Tuesday 2 December", with the year when it is not `now`'s year; in the local zone. */
function dayWords(d: Date, now: Date): string {
  const day = `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === now.getFullYear() ? day : `${day} ${d.getFullYear()}`;
}

/**
 * EX-2: the line under This sitting's title, "Since 13:05: 3 moments added,
 * 2 chapters changed, 1 question decided", or "Since 13:05: nothing changed
 * yet". A sitting that began on another day names the day after the time.
 */
export function sittingSummary(
  counts: SittingCounts,
  startedAt: number,
  now: number = Date.now(),
): string {
  const start = new Date(startedAt);
  const today = new Date(now);
  const time = stepTime(startedAt);
  const since = sameDay(start, today) ? time : `${time} on ${dayWords(start, today)}`;
  return `Since ${since}: ${clauses(counts) || 'nothing changed yet'}`;
}

/**
 * EX-2: the desk's line at the next open, "Last sitting, Tuesday 2 December:
 * 3 moments added, 2 chapters changed, 1 question decided." The day is the
 * sitting's end in the local zone, with the year when it is not this year.
 * Null when there was no last sitting or it changed nothing.
 */
export function lastSittingLine(last: Sitting | null, now: Date): string | null {
  if (!last) return null;
  const said = clauses(last.counts);
  const ended = new Date(last.endedAt);
  if (!said || Number.isNaN(ended.getTime())) return null;
  return `Last sitting, ${dayWords(ended, now)}: ${said}.`;
}

/**
 * EX-2: the notes of one sitting, one at a time. A note is sent only when
 * the counts differ from the last one sent (every note raises `rev`, PH-9),
 * never for a sitting that changed nothing, and a note asked for while one
 * is on its way waits for it, then reads the counts again, so a caller that
 * awaits `note` knows its counts have landed.
 */
export class SittingNotes {
  private said: string | null = null;
  private inflight: Promise<void> | null = null;

  /** True when `counts` differ from the last counts sent. */
  differs(counts: SittingCounts): boolean {
    return JSON.stringify(counts) !== (this.said ?? '{}');
  }

  /**
   * Send through `send` the counts `read` gives now, after any note still on
   * its way. A failed send is tried again by the next note.
   */
  async note(
    read: () => SittingCounts,
    send: (counts: SittingCounts) => Promise<unknown>,
  ): Promise<void> {
    while (this.inflight) await this.inflight;
    const counts = read();
    if (!this.differs(counts)) return;
    const was = this.said;
    this.said = JSON.stringify(counts);
    const sending: Promise<void> = send(counts)
      .then(
        () => undefined,
        () => {
          this.said = was;
        },
      )
      .finally(() => {
        if (this.inflight === sending) this.inflight = null;
      });
    this.inflight = sending;
    await sending;
  }
}
