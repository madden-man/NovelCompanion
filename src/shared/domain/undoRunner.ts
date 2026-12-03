import { plainErrorMessage } from '../errors';
import { ENTRY_MOVED_MESSAGE } from '../freshness';
/**
 * Replaying undo and redo steps through the write path (ED-3, ARCHITECTURE
 * rule 5). Every step records what it expects to find, and a step whose
 * fields changed since is skipped instead of writing old values over newer
 * ones. Pure apart from the `UndoIO` it is given, so unit and integration
 * tests drive the same logic the renderer uses.
 */
import { manifests, entryTitle } from '../schema';
import type { EntryCollection } from '../schema';
import { contentOf, patchBetween } from './diff';
import { labelPath } from './issues';
import { deepEqual } from './paths';
import type { Doc } from './paths';
import { UndoStack } from './undo';
import type { Command } from './undo';

export type Op =
  | {
      kind: 'update';
      collection: EntryCollection;
      id: string;
      patch: Doc;
      /** The values these fields must hold for the step to apply. */
      expect: Doc;
    }
  | { kind: 'delete'; collection: EntryCollection; id: string }
  | { kind: 'restore'; collection: EntryCollection; id: string }
  | { kind: 'rename'; listId: string; itemId: string; label: string; expect: string }
  /** SM-7: a write outside the entries (the scene outline); `check` names why it cannot apply. */
  | { kind: 'run'; apply: () => Promise<void>; check: () => Promise<string | null> };

export type UndoCommand = Command<Op>;

/** An op that writes one entry. */
export type EntryOp = Extract<Op, { kind: 'update' | 'delete' | 'restore' }>;

const isEntryOp = (op: Op): op is EntryOp =>
  op.kind === 'update' || op.kind === 'delete' || op.kind === 'restore';

export interface UndoIO {
  /** The stored entry, including one in the trash, or undefined. */
  get(collection: EntryCollection, id: string): Promise<Doc | undefined>;
  listLabel(listId: string, itemId: string): Promise<string | undefined>;
  apply(op: Op): Promise<void>;
  /**
   * A58 (PH-11): write several entry ops in one transaction, refused as a
   * whole when any entry changed since its check read it.
   */
  applyEntries?(ops: EntryOp[]): Promise<void>;
}

/**
 * The entry ops of a step that go through one batch write: two or more, each
 * on its own entry. Null when the step writes them one by one.
 */
function batchOf(ops: readonly Op[], io: UndoIO): EntryOp[] | null {
  if (!io.applyEntries) return null;
  const entries = ops.filter(isEntryOp);
  const keys = new Set(entries.map((o) => `${o.collection}/${o.id}`));
  return entries.length > 1 && keys.size === entries.length ? entries : null;
}

/** A field edit: undo writes the old values back, redo the new ones. */
export function editCommand(
  label: string,
  collection: EntryCollection,
  id: string,
  before: Doc,
  after: Doc,
): UndoCommand {
  const { forward, backward } = patchBetween(before, after);
  return {
    label,
    undo: [{ kind: 'update', collection, id, patch: backward, expect: forward }],
    redo: [{ kind: 'update', collection, id, patch: forward, expect: backward }],
    // EX-2: a field edit changes one entry, now; a question whose state turns decided is decided.
    at: Date.now(),
    touched: { collection, id },
    verb:
      collection === 'openQuestions' && after.state === 'decided' && before.state !== 'decided'
        ? 'decided'
        : 'changed',
  };
}

/**
 * PL-3: a reorder changes order fields on several entries (a chapter's reading
 * order and part, a beat's per-arc positions); undo puts the old values back.
 */
export function reorderCommand(
  label: string,
  collection: EntryCollection,
  changes: readonly { id: string; before: Doc; after: Doc }[],
): UndoCommand {
  const step = (from: 'before' | 'after', to: 'before' | 'after'): Op[] =>
    changes.map((c) => ({
      kind: 'update',
      collection,
      id: c.id,
      patch: c[to],
      expect: c[from],
    }));
  return { label, undo: step('after', 'before'), redo: step('before', 'after') };
}

export function createCommand(collection: EntryCollection, id: string, title: string): UndoCommand {
  return {
    label: `Created ${title}`,
    undo: [{ kind: 'delete', collection, id }],
    redo: [{ kind: 'restore', collection, id }],
    at: Date.now(),
    touched: { collection, id },
    verb: 'added',
  };
}

export function deleteCommand(collection: EntryCollection, id: string, title: string): UndoCommand {
  return {
    label: `Moved ${title} to the trash`,
    undo: [{ kind: 'restore', collection, id }],
    redo: [{ kind: 'delete', collection, id }],
    at: Date.now(),
    touched: { collection, id },
    verb: 'removed',
  };
}

export function restoreCommand(
  collection: EntryCollection,
  id: string,
  title: string,
): UndoCommand {
  return {
    label: `Restored ${title} from the trash`,
    undo: [{ kind: 'delete', collection, id }],
    redo: [{ kind: 'restore', collection, id }],
    at: Date.now(),
    touched: { collection, id },
    verb: 'restored',
  };
}

export function renameCommand(
  listLabel: string,
  listId: string,
  itemId: string,
  from: string,
  to: string,
  /** Items keyed by their text, such as custom choices, change ID when renamed. */
  itemIdAfter: string = itemId,
): UndoCommand {
  return {
    label: `Renamed ${from} to ${to} in ${listLabel}`,
    undo: [{ kind: 'rename', listId, itemId: itemIdAfter, label: from, expect: to }],
    redo: [{ kind: 'rename', listId, itemId, label: to, expect: from }],
  };
}

/**
 * Why a step was skipped: a newer change, an entry deleted forever, a check
 * that failed, or (A58, PH-11) an entry that changed somewhere else after the
 * check read it, which the write path refused.
 */
export type SkipWhy = 'changed' | 'gone' | 'error' | 'moved';

/** PH-11: the write path refused the step because its entry moved elsewhere. */
const movedElsewhere = (e: unknown): boolean =>
  String((e as { message?: unknown } | null)?.message ?? e).includes(ENTRY_MOVED_MESSAGE);

const GONE = 'the entry no longer exists';

/** Why a step cannot apply, in plain words, or null when it can. */
async function blocked(op: Op, io: UndoIO): Promise<string | null> {
  if (op.kind === 'run') return op.check();
  if (op.kind === 'rename') {
    const label = await io.listLabel(op.listId, op.itemId);
    return label === op.expect
      ? null
      : `the item ${op.expect} is now called ${label ?? 'something else'}`;
  }
  const doc = await io.get(op.collection, op.id);
  if (!doc) return GONE;
  if (op.kind === 'delete')
    return doc.deletedAt ? `${entryTitle(doc)} is already in the trash` : null;
  if (op.kind === 'restore')
    return doc.deletedAt ? null : `${entryTitle(doc)} is no longer in the trash`;
  const current = contentOf(doc);
  const changed = Object.keys(op.expect).filter(
    (k) => !deepEqual(current[k] ?? null, op.expect[k] ?? null),
  );
  if (changed.length === 0) return null;
  const labels = changed.map((k) => labelPath(manifests[op.collection], k)).join(', ');
  return `${labels} on ${entryTitle(doc)}`;
}

export type StepResult =
  | { status: 'applied'; label: string }
  | { status: 'skipped'; label: string; reason: string; why?: SkipWhy }
  | { status: 'failed'; label: string; error: string }
  | { status: 'empty' };

/** Undo and redo with the guard: the stacks stay consistent whatever happens. */
export class UndoManager {
  readonly stack = new UndoStack<Op>();

  record(cmd: UndoCommand): void {
    this.stack.push(cmd);
  }

  async step(direction: 'undo' | 'redo', io: UndoIO): Promise<StepResult> {
    const cmd = direction === 'undo' ? this.stack.undo() : this.stack.redo();
    if (!cmd) return { status: 'empty' };
    const ops = cmd[direction];
    for (const op of ops) {
      let reason: string | null;
      let why: SkipWhy = 'changed';
      try {
        reason = await blocked(op, io);
        if (reason === GONE) why = 'gone';
      } catch (e) {
        // A check that cannot even look is a step that cannot apply: skip it with the reason,
        // so the stacks stay consistent and the next step still runs.
        reason = plainErrorMessage(e);
        why = 'error';
      }
      if (reason) {
        // The step would overwrite a newer change, so it is dropped, not kept for later.
        if (direction === 'undo') this.stack.discardUndone();
        else this.stack.discardDone();
        return why === 'changed'
          ? { status: 'skipped', label: cmd.label, reason }
          : { status: 'skipped', label: cmd.label, reason, why };
      }
    }
    try {
      const batch = batchOf(ops, io);
      if (batch && io.applyEntries) {
        // PH-11: every entry is written in one transaction or none is, before the other writes.
        await io.applyEntries(batch);
        for (const op of ops) if (!isEntryOp(op)) await io.apply(op);
      } else {
        for (const op of ops) await io.apply(op);
      }
      return { status: 'applied', label: cmd.label };
    } catch (e) {
      if (movedElsewhere(e)) {
        // Like a newer change found by the check: dropped, and every other step stays.
        if (direction === 'undo') this.stack.discardUndone();
        else this.stack.discardDone();
        return { status: 'skipped', label: cmd.label, reason: ENTRY_MOVED_MESSAGE, why: 'moved' };
      }
      if (direction === 'undo') this.stack.revertUndo();
      else this.stack.revertRedo();
      return {
        status: 'failed',
        label: cmd.label,
        error: plainErrorMessage(e),
      };
    }
  }
}

/** The line the interface shows after a step. */
export function stepNotice(direction: 'undo' | 'redo', r: StepResult): string {
  const verb = direction === 'undo' ? 'Undo' : 'Redo';
  switch (r.status) {
    case 'empty':
      return direction === 'undo' ? 'Nothing to undo.' : 'Nothing to redo.';
    case 'applied':
      return `${direction === 'undo' ? 'Undid' : 'Redid'}: ${r.label}`;
    case 'skipped':
      if (r.why === 'gone')
        return `${verb} skipped: the entry no longer exists (it was deleted forever), so nothing was written.`;
      if (r.why === 'error') return `${verb} skipped: ${r.reason} Nothing was written.`;
      if (r.why === 'moved')
        return `${verb} skipped: this entry changed somewhere else since that step, so nothing was written.`;
      return `${verb} skipped: this field changed since that step, so nothing was overwritten (${r.reason}).`;
    case 'failed':
      return `Could not ${direction}: ${r.error}`;
  }
}
