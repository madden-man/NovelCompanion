import { describe, expect, test } from 'vitest';
import {
  lastSittingLine,
  sittingCounts,
  sittingNoun,
  sittingSummary,
} from '../../src/shared/domain/sitting';
import type { Command, SittingVerb } from '../../src/shared/domain/undo';
import { editCommand } from '../../src/shared/domain/undoRunner';
import type { EntryCollection } from '../../src/shared/schema';
import { ENTRY_COLLECTIONS } from '../../src/shared/schema';
import { Sitting, SittingsDoc } from '../../src/shared/sittings';

const step = (collection?: EntryCollection, verb?: SittingVerb, id = 'x'): Command<unknown> => ({
  label: 'A step',
  undo: [],
  redo: [],
  at: 0,
  ...(collection ? { touched: { collection, id } } : {}),
  ...(verb ? { verb } : {}),
});

/** 13:05 on Tuesday 2 December 2025, in the local zone (the spec's example day). */
const START = new Date(2025, 11, 2, 13, 5).getTime();
const LATER = new Date(2025, 11, 2, 15, 40).getTime();

describe('EX-2 the steps of a sitting', () => {
  test('EX-2 a step carries when, which and what; editCommand fills all three', () => {
    const before = Date.now();
    const cmd = editCommand(
      'Changed Role on Margaret Hale',
      'characters',
      'H1',
      { role: 'a' },
      {
        role: 'b',
      },
    );
    expect(cmd.touched).toEqual({ collection: 'characters', id: 'H1' });
    expect(cmd.verb).toBe('changed');
    expect(cmd.at).toBeGreaterThanOrEqual(before);
    expect(cmd.at).toBeLessThanOrEqual(Date.now());
  });

  test('EX-2 sittingCounts counts by verb and collection, and steps with no entry as other', () => {
    const counts = sittingCounts([
      step('moments', 'added'),
      step('chapters', 'changed'),
      step('moments', 'added'),
      step('openQuestions', 'decided'),
      step(),
      step('moments', 'added'),
      step('chapters', 'changed'),
      step(),
      // A step with an entry and no verb counts as a change.
      step('places'),
    ]);
    expect(counts).toEqual({
      'added moments': 3,
      'changed chapters': 2,
      'decided openQuestions': 1,
      other: 2,
      'changed places': 1,
    });
    expect(sittingCounts([])).toEqual({});
  });

  test('EX-2 every collection has its plain plural and singular noun', () => {
    for (const c of ENTRY_COLLECTIONS) {
      expect(sittingNoun(c, 2), c).not.toBe('entries');
      expect(sittingNoun(c, 2), c).not.toMatch(/[A-Z]/);
    }
    expect(sittingNoun('worldEvents', 2)).toBe('world events');
    expect(sittingNoun('worldEvents', 1)).toBe('world event');
    expect(sittingNoun('eraStates', 2)).toBe('eras');
    expect(sittingNoun('culturalEntries', 1)).toBe('cultural line');
    expect(sittingNoun('glossaryTerms', 2)).toBe('glossary terms');
    expect(sittingNoun('openQuestions', 1)).toBe('question');
    expect(sittingNoun('notebookPages', 2)).toBe('notebook pages');
    expect(sittingNoun('families', 1)).toBe('family');
  });
});

describe('EX-2 the summary line', () => {
  const counts = sittingCounts([
    step('moments', 'added'),
    step('moments', 'added'),
    step('moments', 'added'),
    step('chapters', 'changed'),
    step('chapters', 'changed'),
    step('openQuestions', 'decided'),
  ]);

  test('EX-2 sittingSummary says the start time and each count, most first', () => {
    expect(sittingSummary(counts, START, LATER)).toBe(
      'Since 13:05: 3 moments added, 2 chapters changed, 1 question decided',
    );
  });

  test('EX-2 sittingSummary uses the singular for one and ends with the other changes', () => {
    expect(sittingSummary({ ...counts, other: 2 }, START, LATER)).toBe(
      'Since 13:05: 3 moments added, 2 chapters changed, 1 question decided, and 2 other changes',
    );
    expect(sittingSummary({ 'removed worldEvents': 1, other: 1 }, START, LATER)).toBe(
      'Since 13:05: 1 world event removed, and 1 other change',
    );
    expect(sittingSummary({ other: 4 }, START, LATER)).toBe('Since 13:05: 4 other changes');
  });

  test('EX-2 sittingSummary says nothing changed yet when every count is 0', () => {
    expect(sittingSummary({}, START, LATER)).toBe('Since 13:05: nothing changed yet');
    expect(sittingSummary({ 'added moments': 0, other: 0 }, START, LATER)).toBe(
      'Since 13:05: nothing changed yet',
    );
  });

  test('EX-2 sittingSummary keeps the first counted first on a tie, and names the day of a sitting begun before today', () => {
    expect(
      sittingSummary(
        { 'moved chapters': 1, 'restored places': 1, 'added families': 2 },
        START,
        LATER,
      ),
    ).toBe('Since 13:05: 2 families added, 1 chapter moved, 1 place restored');
    const nextDay = new Date(2025, 11, 3, 9, 0).getTime();
    expect(sittingSummary({ 'added moments': 1 }, START, nextDay)).toBe(
      'Since 13:05 on Tuesday 2 December: 1 moment added',
    );
  });
});

describe('EX-2 the Last sitting line', () => {
  const last = {
    startedAt: new Date(START).toISOString(),
    endedAt: new Date(LATER).toISOString(),
    counts: { 'added moments': 3, 'changed chapters': 2, 'decided openQuestions': 1 },
  };

  test('EX-2 lastSittingLine names the weekday and date of the end, then the counts', () => {
    expect(lastSittingLine(last, new Date(2025, 11, 3, 9, 0))).toBe(
      'Last sitting, Tuesday 2 December: 3 moments added, 2 chapters changed, 1 question decided.',
    );
  });

  test('EX-2 lastSittingLine adds the year when it is not the current year', () => {
    expect(lastSittingLine(last, new Date(2026, 0, 4, 9, 0))).toBe(
      'Last sitting, Tuesday 2 December 2025: 3 moments added, 2 chapters changed, 1 question decided.',
    );
  });

  test('EX-2 lastSittingLine is null with no last sitting or when it changed nothing', () => {
    const now = new Date(2025, 11, 3);
    expect(lastSittingLine(null, now)).toBeNull();
    expect(lastSittingLine({ ...last, counts: {} }, now)).toBeNull();
    expect(lastSittingLine({ ...last, counts: { 'added moments': 0, other: 0 } }, now)).toBeNull();
    // Other changes alone still count.
    expect(lastSittingLine({ ...last, counts: { other: 1 } }, now)).toBe(
      'Last sitting, Tuesday 2 December: 1 other change.',
    );
  });

  test('EX-2 the stored shape takes ISO times and whole counts, and nothing else', () => {
    expect(Sitting.parse(last)).toEqual(last);
    expect(SittingsDoc.parse({ _id: 'sittings', last })).toEqual({ _id: 'sittings', last });
    expect(Sitting.safeParse({ ...last, startedAt: 'yesterday' }).success).toBe(false);
    expect(Sitting.safeParse({ ...last, counts: { other: 1.5 } }).success).toBe(false);
    expect(Sitting.safeParse({ ...last, extra: true }).success).toBe(false);
  });
});
