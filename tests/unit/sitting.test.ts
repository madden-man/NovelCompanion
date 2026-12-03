import { describe, expect, test } from 'vitest';
import {
  lastSittingLine,
  sittingCounts,
  sittingNoun,
  SittingNotes,
  sittingSummary,
  stepTime,
} from '../../src/shared/domain/sitting';
import type { Command, SittingVerb } from '../../src/shared/domain/undo';
import {
  createCommand,
  deleteCommand,
  editCommand,
  restoreCommand,
} from '../../src/shared/domain/undoRunner';
import { questionCommand } from '../../src/shared/domain/phoneQuestions';
import { mergeCommands } from '../../src/renderer/src/workspace/editable/model';
import { listAddCommand, treeMoveCommand } from '../../src/shared/undoCommands';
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

  test('EX-2 createCommand, deleteCommand and restoreCommand say added, removed and restored', () => {
    const which = { collection: 'moments', id: 'M1' };
    expect(createCommand('moments', 'M1', 'a moment')).toMatchObject({
      touched: which,
      verb: 'added',
    });
    expect(deleteCommand('moments', 'M1', 'a moment')).toMatchObject({
      touched: which,
      verb: 'removed',
    });
    expect(restoreCommand('moments', 'M1', 'a moment')).toMatchObject({
      touched: which,
      verb: 'restored',
    });
    expect(typeof createCommand('moments', 'M1', 'a moment').at).toBe('number');
  });

  test('EX-2 a question whose state turns decided is decided; any other edit of it is changed', () => {
    const decide = editCommand('x', 'openQuestions', 'Q1', { state: 'open' }, { state: 'decided' });
    expect(decide.verb).toBe('decided');
    const reword = editCommand(
      'x',
      'openQuestions',
      'Q1',
      { state: 'decided', decision: 'a' },
      { state: 'decided', decision: 'b' },
    );
    expect(reword.verb).toBe('changed');
    const open = editCommand('x', 'openQuestions', 'Q1', { state: 'decided' }, { state: 'open' });
    expect(open.verb).toBe('changed');
  });

  test('EX-2 a tree move of one person moves that character; a tidy of several is another change', () => {
    const invoke = (() => Promise.resolve({})) as never;
    const one = treeMoveCommand(
      'Moved Ada',
      invoke,
      [{ id: 'A', before: null, after: { x: 1, y: 2 } }],
      String,
    );
    expect(one).toMatchObject({ touched: { collection: 'characters', id: 'A' }, verb: 'moved' });
    const many = treeMoveCommand(
      'Tidied the tree layout',
      invoke,
      [
        { id: 'A', before: null, after: { x: 1, y: 2 } },
        { id: 'B', before: null, after: { x: 3, y: 2 } },
      ],
      String,
    );
    expect(many.touched).toBeUndefined();
    expect(sittingCounts([many])).toEqual({ other: 1 });
  });

  test('EX-2 mergeCommands keeps the time and the one entry written, so an item added on the way does not make it another change', () => {
    const invoke = (() => Promise.resolve({})) as never;
    const added = {
      ...listAddCommand(invoke, 'Kinds', 'kinds', { id: 'k', label: 'Move', parentId: null }),
      at: 5,
    };
    const edit = editCommand(
      'Changed Kind of a moment',
      'moments',
      'M1',
      { kind: null },
      { kind: 'k' },
    );
    const merged = mergeCommands(edit.label, added, edit);
    expect(merged).toMatchObject({
      at: 5,
      touched: { collection: 'moments', id: 'M1' },
      verb: 'changed',
    });
    expect(sittingCounts([merged])).toEqual({ 'changed moments': 1 });
    const two = mergeCommands(
      'Moved the boundary',
      edit,
      editCommand('x', 'moments', 'M2', { a: 1 }, { a: 2 }),
    );
    expect(two.touched).toBeUndefined();
    expect(sittingCounts([two])).toEqual({ other: 1 });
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

  test('EX-2 FN-7 the steps claimed from the phone answers count nowhere in the desk sitting', () => {
    const asked = questionCommand({
      id: 'Q1',
      title: 'Who keeps the key?',
      before: null,
      after: { state: 'open', decision: '' },
    });
    const decided = questionCommand({
      id: 'Q2',
      title: 'Does Iris stay?',
      before: { state: 'open', decision: '' },
      after: { state: 'decided', decision: 'She stays.' },
    });
    expect([asked.fromPhone, decided.fromPhone]).toEqual([true, true]);
    expect(sittingCounts([asked, decided])).toEqual({});
    expect(sittingCounts([asked, step('moments', 'added'), decided])).toEqual({
      'added moments': 1,
    });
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

  test('EX-2 stepTime gives a step time as HH:MM in the local zone', () => {
    expect(stepTime(START)).toBe('13:05');
    expect(stepTime(new Date(2025, 11, 2, 9, 7).getTime())).toBe('09:07');
  });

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

describe('EX-2 the notes of a sitting', () => {
  test('EX-2 a note asked for while one is on its way waits for it, then sends only what changed', async () => {
    const sent: { counts: Record<string, number>; done: () => void }[] = [];
    const notes = new SittingNotes();
    const send = (c: Record<string, number>) =>
      new Promise<void>((done) => sent.push({ counts: c, done }));
    let counts: Record<string, number> = { 'added moments': 1 };
    const first = notes.note(() => counts, send);
    await Promise.resolve();
    expect(sent).toHaveLength(1);
    // The same counts asked for again (a close while the timer's note is out): it waits.
    let secondLanded = false;
    const second = notes.note(() => counts, send).then(() => (secondLanded = true));
    await new Promise((r) => setTimeout(r, 0));
    expect(secondLanded).toBe(false);
    expect(sent).toHaveLength(1);
    sent[0]!.done();
    await first;
    await second;
    expect(secondLanded).toBe(true);
    expect(sent).toHaveLength(1);
    // Counts that changed meanwhile are sent once the earlier note has landed.
    counts = { 'added moments': 1, 'changed chapters': 1 };
    const third = notes.note(() => counts, send);
    const fourth = notes.note(() => counts, send);
    await new Promise((r) => setTimeout(r, 0));
    expect(sent).toHaveLength(2);
    expect(sent[1]!.counts).toEqual(counts);
    sent[1]!.done();
    await Promise.all([third, fourth]);
    expect(sent).toHaveLength(2);
  });

  test('EX-2 nothing is noted for a sitting that changed nothing, and a failed note is tried again', async () => {
    const sent: Record<string, number>[] = [];
    let fail = true;
    const notes = new SittingNotes();
    const send = async (counts: Record<string, number>) => {
      sent.push(counts);
      if (fail) throw new Error('offline');
    };
    await notes.note(() => ({}), send);
    expect(sent).toEqual([]);
    await notes.note(() => ({ other: 1 }), send);
    expect(notes.differs({ other: 1 })).toBe(true);
    fail = false;
    await notes.note(() => ({ other: 1 }), send);
    expect(sent).toEqual([{ other: 1 }, { other: 1 }]);
    expect(notes.differs({ other: 1 })).toBe(false);
  });
});
