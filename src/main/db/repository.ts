import { BRIDGE_META_ID } from '../../shared/bridge';
import { withMarks } from '../../shared/domain/tray';
import type { TrayMarks } from '../../shared/domain/tray';
import {
  PHONE_WAITS_META_ID,
  PhoneWaitsDoc,
  WaitingLine,
  nextWaits,
  readWaits,
} from '../../shared/phoneWaits';
import { SITTINGS_META_ID, Sitting, SittingsDoc, readLastSitting } from '../../shared/sittings';
import { HeardAlbum, MUSIC_META_ID, MusicDoc, readHeard } from '../../shared/musicMeta';
import type { WaitingInput } from '../../shared/phoneWaits';
import { EventEmitter } from 'node:events';
import { monotonicFactory } from 'ulid';
import type { ClientSession, Collection, Document } from 'mongodb';
import { z } from 'zod';
import {
  BibleSettings as BibleSettingsSchema,
  BibleSettingsPatch,
  DERIVED_LIST_IDS,
  HexColor,
  LIST_IDS,
  ListDoc,
  bibleSettings,
  Proposal,
  collectionInfo,
  entrySchemas,
  entryTitle,
  isEntryCollection,
  manifests,
} from '../../shared/schema';
import type {
  AnyListId,
  DerivedListId,
  EntryCollection,
  EntryInput,
  EntryOf,
  ListItem,
  ListItemInput,
  StoredListItem,
} from '../../shared/schema';
import type { BibleSettings } from '../../shared/schema';
import { diffEntries } from '../../shared/domain/diff';
import type { FieldChange } from '../../shared/domain/diff';
import { unknownPaths } from '../../shared/domain/schemaPaths';
import { StoryTimeValue } from '../../shared/storyTime';
import {
  countListUsage,
  derivedRename,
  moveItem,
  newItemId,
  parentProblem,
} from '../../shared/domain/lists';
import type { CollectionDocs } from '../../shared/domain/lists';
import type { SelectionSettings } from '../../shared/domain/brief/selection';
import { regionIdsFrom } from './migrations/011-vocabulary';
import { eraRangeFromItem } from '../../shared/domain/timeline';
import { shiftStrand } from '../../shared/domain/strands';
import { computeWarnings } from '../../shared/domain/warnings';
import { ROMANIZATION_META_ID, settingsFromMeta } from '../../shared/domain/romanization';
import type { RomanizationSettings } from '../../shared/domain/romanization';
import { ownAncestorMessage, wouldBeOwnAncestor } from '../../shared/domain/tree';
import type { FieldWarning } from '../../shared/domain/warnings';
import type { ReadModel, StoredDoc } from '../readmodel';
import type { SearchIndex } from '../search';
import type { BibleHandle } from './bibles';
import {
  SCENE_OUTLINE_ID,
  SCENE_VERSIONS_COLLECTION,
  sameYears,
  sceneCount,
  sameBreaks,
  sceneBreaks,
  sceneOutlineText,
  sceneYears,
  startsNewVersion,
} from '../../shared/domain/sceneOutline';
import type { SceneBreaks, SceneYears } from '../../shared/domain/sceneOutline';
// a47-guard
import { CLAUDE_FEATURES } from '../../shared/claude';
import type { ClaudeFeature } from '../../shared/claude';
import { ListRef, MINTABLE_LISTS } from '../../shared/schema';
import type { ListAddProposal } from '../../shared/schema';
// A55
import { NOTEBOOK_COLLECTION, NotebookPage } from '../../shared/schema';
import type { NotebookOp } from '../../shared/domain/notebook';
// A58
import { ELSEWHERE_MESSAGE, ENTRY_MOVED_MESSAGE, REV_META_ID } from '../../shared/freshness';
import { RevTracker, raiseRev, readRev } from './rev';

export type ChangeOp = 'create' | 'update' | 'softDelete' | 'restore';

export interface ChangeEvent {
  bible: string;
  /** A55: `notebookPages` is not an entry collection, but its pages change like entries. */
  collection: EntryCollection | typeof NOTEBOOK_COLLECTION;
  id: string;
  op: ChangeOp | 'purge';
}

export interface ListView {
  _id: AnyListId | string;
  label: string;
  /** Derived lists hold entries; their items are renamed through those entries. */
  derived: boolean;
  /** Items can be renamed but not added or removed. */
  fixedItems: boolean;
  items: ListViewItem[];
}

export type ListViewItem = StoredListItem & { usage: number; detail?: string };

/** Hooks for tests that need to fail a write part way. */
export interface RepositoryOptions {
  /** Called inside every transaction after its writes, before it commits. Throwing aborts it. */
  midTransaction?: (session: ClientSession) => Promise<void>;
}

export class RepositoryError extends Error {
  override name = 'RepositoryError';
}

export class ValidationError extends RepositoryError {
  override name = 'ValidationError';
  constructor(
    message: string,
    readonly issues: z.core.$ZodIssue[],
    /** The section, so a plain message can name the field by its label (NF-3). */
    readonly collection?: string,
  ) {
    super(message);
  }
}

type CreateInput<C extends EntryCollection> = Omit<
  EntryInput<C>,
  '_id' | 'createdAt' | 'modifiedAt' | 'deletedAt'
> & { _id?: string };

type Patch<C extends EntryCollection> = Partial<
  Omit<EntryInput<C>, '_id' | 'createdAt' | 'modifiedAt' | 'deletedAt'>
>;

interface Change {
  collection: EntryCollection;
  op: ChangeOp;
  next: StoredDoc;
  prior: StoredDoc | null;
}

const newId = monotonicFactory();

const isDerived = (id: string): id is DerivedListId =>
  (DERIVED_LIST_IDS as readonly string[]).includes(id);

/**
 * The one write path (ARCHITECTURE rule 2). Every mutation validates with zod,
 * writes the entries in one transaction, updates the read
 * model, patches the search index, and emits a change event.
 */
export class Repository {
  private readonly emitter = new EventEmitter();
  /** A58 (PH-6, PH-8): the bible's `rev` as this process has seen and moved it. */
  private readonly revs = new RevTracker();

  constructor(
    private readonly bible: BibleHandle,
    private readonly model: ReadModel,
    private readonly index: SearchIndex,
    private readonly now: () => Date = () => new Date(),
    private readonly options: RepositoryOptions = {},
  ) {}

  /** Runs before a bulk change (a list rename, an approved proposal, an import) so it can take a snapshot first (BK-1). */
  beforeBulk: ((reason: string) => Promise<void>) | null = null;

  private async bulkGuard(reason: string): Promise<void> {
    await this.beforeBulk?.(reason);
  }

  get name(): string {
    return this.bible.id;
  }

  onChange(listener: (e: ChangeEvent) => void): () => void {
    this.emitter.on('change', listener);
    return () => this.emitter.off('change', listener);
  }

  /** A proposal was made, edited, refreshed, approved, or rejected. */
  onProposalsChange(listener: () => void): () => void {
    this.emitter.on('proposals', listener);
    return () => this.emitter.off('proposals', listener);
  }

  /** Lists changed: a rename, an added item, or a tag first used. */
  onListsChange(listener: () => void): () => void {
    this.emitter.on('lists', listener);
    return () => this.emitter.off('lists', listener);
  }

  private collection(c: EntryCollection): Collection<StoredDoc> {
    return this.bible.collection<StoredDoc>(c);
  }

  private validate<C extends EntryCollection>(c: C, doc: unknown, shape = true): EntryOf<C> {
    const result = entrySchemas[c].safeParse(doc);
    if (!result.success) {
      throw new ValidationError(
        `This ${c} entry is not valid: ${z.prettifyError(result.error)}`,
        result.error.issues,
        c,
      );
    }
    const data = result.data as EntryOf<C>;
    if (shape) this.checkShape(c, data as unknown as StoredDoc);
    return data;
  }

  /** Shape rules that need other data: nobody may be their own ancestor (FT-6). */
  private checkShape(c: EntryCollection, doc: StoredDoc, ancestry = true): void {
    if (ancestry && c === 'parentLinks' && !doc.deletedAt) this.checkNotOwnAncestor(doc, []);
  }

  /**
   * FT-6: nobody may be their own ancestor. Every parent link in force counts,
   * whoever it names, plus the links written in the same transaction.
   */
  private checkNotOwnAncestor(doc: StoredDoc, batch: StoredDoc[]): void {
    const links = [...this.model.all('parentLinks'), ...batch]
      .filter((l) => !l.deletedAt && l._id !== doc._id)
      .map((l) => ({ parentId: String(l.parentId), childId: String(l.childId) }));
    const parentId = String(doc.parentId);
    const childId = String(doc.childId);
    if (!wouldBeOwnAncestor(links, parentId, childId)) return;
    const name = (id: string) => entryTitle(this.model.get('characters', id) ?? { title: id });
    const message = ownAncestorMessage(name(parentId), name(childId));
    throw new ValidationError(message, [
      { code: 'custom', message, path: ['childId'], input: doc } as z.core.$ZodIssue,
    ]);
  }

  private assertCollection(c: string): asserts c is EntryCollection {
    if (!isEntryCollection(c)) throw new RepositoryError(`Unknown section: ${c}`);
  }

  private async transact<T>(fn: (session: ClientSession) => Promise<T>): Promise<T> {
    const session = this.bible.client.startSession();
    try {
      let out: T | undefined;
      await session.withTransaction(async () => {
        out = await fn(session);
      });
      // A transaction aborted from inside (a killed write) ends without an error; it saved nothing.
      const state = (session.transaction as unknown as { state: string }).state;
      if (state === 'TRANSACTION_ABORTED' || state === 'NO_TRANSACTION') {
        throw new RepositoryError(
          'The write was cancelled before it finished, so nothing was saved.',
        );
      }
      return out as T;
    } finally {
      await session.endSession();
    }
  }

  /**
   * Write every change in one transaction, then update the
   * read model and search index and announce each change. `extra` runs inside
   * the same transaction for list and proposal updates.
   */
  private async commit(
    changes: Change[],
    extra?: (session: ClientSession) => Promise<void>,
    listsAfter: ListDoc[] = [],
  ): Promise<void> {
    const listUpdates = [...listsAfter];
    this.settleRegions(changes, listUpdates); // a47-model
    // PH-8: a freshen waits for this write, so it never reads its number before it is noted.
    await this.tracked(async () => {
      let rev = 0;
      await this.transact(async (session) => {
        await this.writeChanges(changes, session);
        for (const list of listUpdates) {
          await this.bible
            .collection<ListDoc>('lists')
            .replaceOne({ _id: list._id }, list, { session, upsert: true });
        }
        await extra?.(session);
        rev = await raiseRev(this.bible, session);
        await this.options.midTransaction?.(session);
      });
      this.revs.wrote(rev);
    });
    for (const list of listUpdates) this.model.put('lists', list as unknown as StoredDoc);
    for (const ch of changes) {
      this.model.put(ch.collection, ch.next);
      this.index.upsert(ch.collection, ch.next);
    }
    for (const ch of changes) {
      this.emitter.emit('change', {
        bible: this.bible.id,
        collection: ch.collection,
        id: ch.next._id,
        op: ch.op,
      });
    }
    if (listUpdates.length) this.emitter.emit('lists');
  }

  /**
   * Insert the new entries together and replace the changed ones (each only if
   * it has not changed since it was read), so a large batch is a handful of
   * round trips rather than one per entry.
   */
  private async writeChanges(changes: Change[], session: ClientSession): Promise<void> {
    const byCollection = new Map<EntryCollection, Change[]>();
    for (const ch of changes) {
      const list = byCollection.get(ch.collection) ?? [];
      list.push(ch);
      byCollection.set(ch.collection, list);
    }
    for (const [collection, list] of byCollection) {
      const creates = list.filter((ch) => ch.prior === null);
      const updates = list.flatMap((ch) => (ch.prior ? [{ prior: ch.prior, next: ch.next }] : []));
      const target = this.collection(collection);
      if (creates.length) {
        await target.insertMany(
          creates.map((ch) => ch.next),
          { session, ordered: true },
        );
      }
      for (const u of updates) {
        const res = await target.replaceOne(
          { _id: u.prior._id, modifiedAt: u.prior.modifiedAt } as Document,
          u.next,
          { session },
        );
        // A58 (PH-11): written elsewhere after it was read; the guard freshens the bible.
        if (res.matchedCount !== 1) throw new EntryMoved();
      }
    }
  }

  private async current(c: EntryCollection, id: string): Promise<StoredDoc> {
    const doc = await this.collection(c).findOne({ _id: id });
    if (!doc) throw new RepositoryError(`No ${c} entry has the ID ${id}.`);
    return doc;
  }

  /** A56, A58 (PH-11): the stored entry, unless it moved since the writer read it. */
  private expected(prior: StoredDoc, opts: Pick<WriteOptions, 'expectModifiedAt'>): StoredDoc {
    if (opts.expectModifiedAt !== undefined && String(prior.modifiedAt) !== opts.expectModifiedAt) {
      throw new EntryMoved();
    }
    return prior;
  }

  private stamp(prior: StoredDoc): string {
    // modifiedAt is the optimistic concurrency token, so it must change.
    let at = this.now().toISOString();
    if (at <= String(prior.modifiedAt)) {
      at = new Date(Date.parse(String(prior.modifiedAt)) + 1).toISOString();
    }
    return at;
  }

  private stripSystem(patch: Record<string, unknown>): Record<string, unknown> {
    // Identity, creation time, and trash state change only through their own paths.
    const {
      _id: _ignoredId,
      createdAt: _ignoredCreated,
      modifiedAt: _ignoredModified,
      deletedAt: _ignoredDeleted,
      ...rest
    } = patch;
    return rest;
  }

  private buildCreate<C extends EntryCollection>(
    c: C,
    input: Record<string, unknown>,
    opts: WriteOptions = {},
  ): Change {
    return this.buildCreateWith(c, input, true, opts);
  }

  /** A create whose shape checks run later, against the whole batch. */
  private buildCreateUnchecked(c: EntryCollection, input: Record<string, unknown>): Change {
    return this.buildCreateWith(c, input, false);
  }

  private buildCreateWith(
    c: EntryCollection,
    input: Record<string, unknown>,
    shape: boolean,
    opts: WriteOptions = {},
  ): Change {
    if (!opts.importer) this.refuseLocked(c, {}, input);
    const at = this.now().toISOString();
    const rest = this.stripSystem(input);
    const id = typeof input._id === 'string' && input._id ? input._id : newId();
    const doc = this.validate(c, { ...rest, _id: id, createdAt: at, modifiedAt: at }, shape);
    this.checkVocabulary(c, doc as StoredDoc, null);
    if (this.model.get(c, id)) throw new RepositoryError(`An entry with the ID ${id} exists.`);
    return { collection: c, op: 'create', next: doc as StoredDoc, prior: null };
  }

  private buildUpdate(
    c: EntryCollection,
    prior: StoredDoc,
    patch: Record<string, unknown>,
    opts: WriteOptions = {},
  ): Change {
    if (!opts.importer) this.refuseLocked(c, prior, patch);
    const doc = this.validate(c, {
      ...prior,
      ...this.stripSystem(patch),
      modifiedAt: this.stamp(prior),
    });
    this.checkVocabulary(c, doc as StoredDoc, prior);
    return { collection: c, op: 'update', next: doc as StoredDoc, prior };
  }

  private buildSoftDelete(c: EntryCollection, prior: StoredDoc): Change {
    if (prior.deletedAt) throw new RepositoryError('This entry is already in the trash.');
    const at = this.stamp(prior);
    const doc = this.validate(c, { ...prior, deletedAt: at, modifiedAt: at });
    return { collection: c, op: 'softDelete', next: doc as StoredDoc, prior };
  }

  async create<C extends EntryCollection>(
    c: C,
    input: CreateInput<C>,
    opts: WriteOptions = {},
  ): Promise<EntryOf<C>> {
    this.assertCollection(c);
    const change = this.buildCreate(c, input as Record<string, unknown>, opts);
    await this.commit([change]);
    return change.next as EntryOf<C>;
  }

  /**
   * Create several entries in one transaction, for in-tree actions that make a
   * person and the link to them together (FT-2), and for loading many at once.
   * Either every entry is written or none is.
   */
  async createMany(
    items: { collection: EntryCollection; data: Record<string, unknown> }[],
    opts: WriteOptions = {},
  ): Promise<StoredDoc[]> {
    const changes: Change[] = [];
    const ids = new Set<string>();
    for (const item of items) {
      this.assertCollection(item.collection);
      const change = this.buildCreateWith(item.collection, item.data, false, opts);
      if (ids.has(change.next._id)) {
        throw new RepositoryError(`Two new entries share the ID ${change.next._id}.`);
      }
      ids.add(change.next._id);
      changes.push(change);
    }
    const links = changes.filter((ch) => ch.collection === 'parentLinks').map((ch) => ch.next);
    for (const ch of changes) {
      this.checkShape(ch.collection, ch.next, false);
      if (ch.collection === 'parentLinks') this.checkNotOwnAncestor(ch.next, links);
    }
    await this.commit(changes);
    return changes.map((ch) => ch.next);
  }

  async update<C extends EntryCollection>(
    c: C,
    id: string,
    patch: Patch<C>,
    opts: WriteOptions = {},
  ): Promise<EntryOf<C>> {
    this.assertCollection(c);
    const prior = this.expected(await this.current(c, id), opts);
    const change = this.buildUpdate(c, prior, patch as Record<string, unknown>, opts);
    await this.commit([change]);
    return change.next as EntryOf<C>;
  }

  /**
   * Several creates, updates, and moves to the trash in one transaction (M8: an alignment run's findings, and Manuscript wins
   * applying a change set together with the finding's new state, CC-4). With
   * `bulk`, a snapshot is taken first (BK-1). Either everything is written or nothing is.
   */
  async writeBatch(
    ops: (
      | { op: 'create'; collection: EntryCollection; data: Record<string, unknown> }
      | {
          op: 'update';
          collection: EntryCollection;
          id: string;
          patch: Record<string, unknown>;
          expectModifiedAt?: string;
        }
      | { op: 'softDelete'; collection: EntryCollection; id: string; expectModifiedAt?: string }
      | { op: 'restore'; collection: EntryCollection; id: string; expectModifiedAt?: string }
    )[],
    opts: { bulk?: string } = {},
  ): Promise<StoredDoc[]> {
    if (!ops.length) return [];
    if (opts.bulk) await this.bulkGuard(opts.bulk);
    const changes: Change[] = [];
    const seen = new Set<string>();
    for (const o of ops) {
      this.assertCollection(o.collection);
      let change: Change;
      if (o.op === 'create') change = this.buildCreate(o.collection, o.data);
      else {
        if (seen.has(`${o.collection}:${o.id}`)) {
          throw new RepositoryError(`One batch changes ${o.id} twice.`);
        }
        // A58 (PH-11): every entry is checked before anything is written.
        const prior = this.expected(await this.current(o.collection, o.id), o);
        change =
          o.op === 'update'
            ? this.buildUpdate(o.collection, prior, o.patch)
            : o.op === 'restore'
              ? this.buildRestore(o.collection, prior)
              : this.buildSoftDelete(o.collection, prior);
      }
      seen.add(`${o.collection}:${change.next._id}`);
      changes.push(change);
    }
    await this.commit(changes);
    return changes.map((c) => c.next);
  }

  /** Move to the trash (ED-5). Links are kept so a restore brings them back. */
  async softDelete<C extends EntryCollection>(
    c: C,
    id: string,
    opts: Pick<WriteOptions, 'expectModifiedAt'> = {},
  ): Promise<EntryOf<C>> {
    this.assertCollection(c);
    const change = this.buildSoftDelete(c, this.expected(await this.current(c, id), opts));
    await this.commit([change]);
    return change.next as EntryOf<C>;
  }

  async restore<C extends EntryCollection>(
    c: C,
    id: string,
    opts: Pick<WriteOptions, 'expectModifiedAt'> = {},
  ): Promise<EntryOf<C>> {
    this.assertCollection(c);
    const change = this.buildRestore(c, this.expected(await this.current(c, id), opts));
    await this.commit([change]);
    return change.next as EntryOf<C>;
  }

  private buildRestore(c: EntryCollection, prior: StoredDoc): Change {
    if (!prior.deletedAt) throw new RepositoryError('This entry is not in the trash.');
    const { deletedAt: _cleared, ...rest } = prior;
    const doc = this.validate(c, { ...rest, modifiedAt: this.stamp(prior) });
    return { collection: c, op: 'restore', next: doc as StoredDoc, prior };
  }

  /** Read from the read model. Entries in the trash are hidden unless asked for. */
  get<C extends EntryCollection>(
    c: C,
    id: string,
    opts: { includeDeleted?: boolean } = {},
  ): EntryOf<C> | undefined {
    this.assertCollection(c);
    const doc = this.model.get(c, id);
    if (!doc || (doc.deletedAt && !opts.includeDeleted)) return undefined;
    return doc as EntryOf<C>;
  }

  list<C extends EntryCollection>(
    c: C,
    opts: { includeDeleted?: boolean; onlyDeleted?: boolean } = {},
  ): EntryOf<C>[] {
    this.assertCollection(c);
    return this.model
      .all(c)
      .filter((d) =>
        opts.onlyDeleted ? Boolean(d.deletedAt) : opts.includeDeleted || !d.deletedAt,
      ) as EntryOf<C>[];
  }

  /** Every entry in the trash, newest first (ED-5). */
  trash(): { collection: EntryCollection; entry: StoredDoc }[] {
    const out: { collection: EntryCollection; entry: StoredDoc }[] = [];
    for (const c of Object.keys(entrySchemas) as EntryCollection[]) {
      for (const d of this.model.all(c)) if (d.deletedAt) out.push({ collection: c, entry: d });
    }
    return out.sort((a, b) => String(b.entry.deletedAt).localeCompare(String(a.entry.deletedAt)));
  }

  /** Field warnings for an entry (ED-10). They never block a write. */
  warnings(c: EntryCollection, doc: StoredDoc): FieldWarning[] {
    return computeWarnings(c, manifests[c], doc, {
      get: (col, id) => this.model.get(col, id),
      find: (id) => this.model.find(id),
      list: (id) => this.model.get('lists', id) as ListDoc | undefined,
      all: (col) => this.model.all(col),
    });
  }

  // ---------- lists (ED-8) ----------

  private allDocs(): CollectionDocs[] {
    return (Object.keys(entrySchemas) as EntryCollection[]).map((c) => ({
      collection: c,
      manifest: manifests[c],
      docs: this.model.all(c),
    }));
  }

  private storedList(listId: string): ListDoc {
    const doc = this.model.get('lists', listId);
    if (!doc) throw new RepositoryError(`There is no list called ${listId}.`);
    return ListDoc.parse(doc);
  }

  private derivedItems(listId: DerivedListId): ListViewItem[] {
    const live = (c: EntryCollection) => this.model.all(c).filter((d) => !d.deletedAt);
    if (listId === 'families') {
      return live('families').map((d) => ({
        id: d._id,
        label: String(d.name),
        parentId: null,
        color: typeof d.color === 'string' ? d.color : null,
        extra: {},
        usage: this.model.backlinks(d._id).length,
      }));
    }
    return live('eraStates')
      .sort((a, b) => Number(a.startYear) - Number(b.startYear))
      .map((d) => ({
        id: d._id,
        label: String(d.name),
        parentId: null,
        color: null,
        extra: {},
        usage: this.model.backlinks(d._id).length,
        detail: `${String(d.startYear)} to ${String(d.endYear)}`,
      }));
  }

  /** Every editable list with how many entries use each item. */
  lists(): ListView[] {
    const all = this.allDocs();
    const stored: ListView[] = LIST_IDS.filter((id) => this.model.get('lists', id)).map((id) => {
      const list = this.storedList(id);
      return {
        _id: id,
        label: list.label,
        derived: false,
        fixedItems: false,
        items: list.items.map((item) => ({
          ...item,
          color: item.color ?? null,
          extra: item.extra ?? {},
          usage: countListUsage(id, item, all),
        })),
      };
    });
    const labels: Record<DerivedListId, string> = {
      families: 'Families',
      eraRanges: 'Era names and ranges',
    };
    const derived: ListView[] = DERIVED_LIST_IDS.map((id) => ({
      _id: id,
      label: labels[id],
      derived: true,
      fixedItems: true,
      items: this.derivedItems(id),
    }));
    return [...stored, ...derived];
  }

  /**
   * Rename a list item (ED-8). A family or an era is renamed through its
   * entry; any other item is renamed in its list, in one transaction.
   */
  async renameListItem(
    listId: string,
    itemId: string,
    label: string,
  ): Promise<{ updated: number; from: string }> {
    const to = label.trim();
    if (!to) throw new RepositoryError('A list item needs a name.');
    await this.bulkGuard('list rename');
    if (isDerived(listId)) {
      const collection = listId === 'families' ? 'families' : 'eraStates';
      const prior = await this.current(collection, itemId);
      const from = String(prior.name);
      const { patch } = derivedRename(listId, prior, to);
      await this.commit([this.buildUpdate(collection, prior, patch)]);
      return { updated: 1, from };
    }
    const list = this.storedList(listId);
    const item = list.items.find((i) => i.id === itemId);
    if (!item) throw new RepositoryError(`The ${list.label} list has no item ${itemId}.`);
    const from = item.label;
    if (from === to) return { updated: 0, from };
    const clash = list.items.find((i) => i.id !== itemId && i.label === to);
    if (clash) {
      throw new RepositoryError(`The ${list.label} list already has an item called ${to}.`);
    }
    const items = list.items.map((i) => (i.id === itemId ? { ...i, label: to } : i));
    // Entries hold the item by its ID, so they show the new label with no change.
    await this.commit([], undefined, [{ ...list, items }]);
    return { updated: 0, from };
  }

  async addListItem(
    listId: string,
    label: string,
    parentId: string | null = null,
    /** The ID to use when it is free (an undo putting an item back); otherwise one is made from the label. */
    wantedId?: string,
    /** A47 (IP-9, IP-10): the item's colour and extra values, such as an age group's range. */
    look: { color?: string | null; extra?: Record<string, string | number> } = {},
  ): Promise<StoredListItem> {
    if (isDerived(listId)) {
      throw new RepositoryError('Items in this list come from the entries themselves.');
    }
    const name = label.trim();
    if (!name) throw new RepositoryError('A list item needs a name.');
    const list = this.storedList(listId);
    if (list.items.some((i) => i.label === name)) {
      throw new RepositoryError(`The ${list.label} list already has an item called ${name}.`);
    }
    if (parentId && !list.items.some((i) => i.id === parentId)) {
      throw new RepositoryError('The parent item is not in this list.');
    }
    const id =
      wantedId && !list.items.some((i) => i.id === wantedId) ? wantedId : newItemId(list, name);
    const item: StoredListItem = {
      id,
      label: name,
      parentId,
      ...this.itemLook(listId, { color: look.color ?? null, extra: look.extra ?? {} }),
    };
    await this.commit([], undefined, [{ ...list, items: [...list.items, item] }]);
    return item;
  }

  /** Remove an unused item. An item in use is kept, and the message says how many use it. */
  async removeListItem(listId: string, itemId: string): Promise<void> {
    if (isDerived(listId)) {
      throw new RepositoryError('Items in this list come from the entries themselves.');
    }
    const list = this.storedList(listId);
    const item = list.items.find((i) => i.id === itemId);
    if (!item) throw new RepositoryError(`The ${list.label} list has no item ${itemId}.`);
    const usage = countListUsage(listId, item, this.allDocs());
    if (usage > 0) {
      throw new RepositoryError(
        `${usage} ${usage === 1 ? 'entry uses' : 'entries use'} ${item.label}. Change them first, or rename the item instead.`,
      );
    }
    if (list.items.some((i) => i.parentId === itemId)) {
      throw new RepositoryError(`${item.label} has items under it. Move or remove them first.`);
    }
    await this.commit([], undefined, [
      { ...list, items: list.items.filter((i) => i.id !== itemId) },
    ]);
  }

  // ---------- proposals (ED-7) ----------

  private proposals() {
    return this.bible.collection<Proposal>('proposals');
  }

  /** Record a change for approval. Nothing in the bible changes. */
  async propose(input: {
    source: Proposal['source'];
    op: Proposal['op'];
    collection: string;
    targetId?: string | null;
    data?: Record<string, unknown>;
    reason?: string;
    listAdd?: ListAddInput;
  }): Promise<Proposal> {
    if (input.op === 'listAdd') return this.proposeListAdd(input);
    this.assertCollection(input.collection);
    const target = input.targetId ? this.model.get(input.collection, input.targetId) : undefined;
    if (input.op !== 'create' && !target) {
      throw new RepositoryError(`No ${input.collection} entry has the ID ${input.targetId}.`);
    }
    // ED-7: a proposal is checked against its kind's schema when it is made, as a deep partial:
    // a field the kind does not have (SM-1, SM-4), top level or nested, is refused now, and so is
    // a value of the wrong shape, not when the proposal is approved.
    if (input.op !== 'delete' && input.data) {
      const schema = entrySchemas[input.collection];
      const data = this.stripSystem(input.data);
      const plural = collectionInfo[input.collection].plural;
      const unknown = unknownPaths(schema, data);
      if (unknown.length) {
        throw new RepositoryError(
          `${plural} have no ${unknown.length === 1 ? 'field' : 'fields'} named ${unknown.join(', ')}, so this change cannot be proposed.`,
        );
      }
      const shape = (schema as unknown as { shape: Record<string, z.ZodType> }).shape;
      for (const [k, v] of Object.entries(data)) {
        const r = shape[k]?.safeParse(v);
        const issue = r && !r.success ? r.error.issues[0] : undefined;
        if (issue) {
          const at = [k, ...issue.path.map(String)].join('.');
          throw new RepositoryError(
            `The proposed ${at} is not valid: ${issue.message}. This change cannot be proposed.`,
          );
        }
      }
    }
    const proposal = Proposal.parse({
      _id: newId(),
      source: input.source,
      op: input.op,
      collection: input.collection,
      targetId: input.targetId ?? null,
      data: input.data ?? {},
      baseModifiedAt: target ? target.modifiedAt : null,
      reason: input.reason ?? '',
      createdAt: this.now().toISOString(),
      ...this.proposalGuard(input, target),
    });
    await this.withRev((session) => this.proposals().insertOne(proposal, { session }));
    this.model.put('proposals', proposal as unknown as StoredDoc);
    this.emitter.emit('proposals');
    return proposal;
  }

  listProposals(state?: Proposal['state']): Proposal[] {
    return (this.model.all('proposals') as unknown as Proposal[])
      .filter((p) => !state || p.state === state)
      .sort((a, b) => a._id.localeCompare(b._id));
  }

  /** What a proposal would change, against the entry as it is now. */
  proposalDiff(id: string): { proposal: Proposal; changes: FieldChange[]; conflict: boolean } {
    const proposal = this.proposal(id);
    if (proposal.op === 'listAdd') return this.listAddDiff(proposal);
    const c = proposal.collection as EntryCollection;
    const current = proposal.targetId ? (this.model.get(c, proposal.targetId) ?? null) : null;
    const after =
      proposal.op === 'delete'
        ? null
        : { ...(current ?? {}), ...this.shownRefs(proposal, this.stripSystem(proposal.data)) };
    const conflict =
      proposal.baseModifiedAt !== null && current?.modifiedAt !== proposal.baseModifiedAt;
    return { proposal, changes: diffEntries(current, after), conflict };
  }

  private proposal(id: string): Proposal {
    const p = this.model.get('proposals', id);
    if (!p) throw new RepositoryError(`There is no proposal with the ID ${id}.`);
    return Proposal.parse(p);
  }

  private pending(id: string): Proposal {
    const proposal = this.proposal(id);
    if (proposal.state !== 'pending') {
      throw new RepositoryError(`This proposal is already ${proposal.state}.`);
    }
    return proposal;
  }

  private async saveProposal(p: Proposal): Promise<Proposal> {
    await this.withRev(async (session) => {
      const res = await this.proposals().replaceOne({ _id: p._id, state: 'pending' }, p, {
        session,
      });
      if (res.matchedCount !== 1) throw new RepositoryError('This proposal was already decided.');
    });
    this.model.put('proposals', p as unknown as StoredDoc);
    this.emitter.emit('proposals');
    return p;
  }

  /**
   * Change what a proposal would write before approving it (ED-7). The new
   * values are checked against the schema now, so approval cannot fail on them.
   */
  async editProposal(id: string, data: Record<string, unknown>): Promise<Proposal> {
    const proposal = this.pending(id);
    if (proposal.op === 'delete') throw new RepositoryError('A deletion has no values to edit.');
    if (proposal.op === 'listAdd') return this.editListAddLabel(proposal, data); // a47-house
    const c = proposal.collection as EntryCollection;
    const clean = this.stripSystem(data);
    if (proposal.op === 'update') {
      this.buildUpdate(c, await this.current(c, String(proposal.targetId)), clean);
    } else {
      this.refuseLocked(c, {}, clean);
      this.validate(c, {
        ...clean,
        _id: 'CHECK',
        createdAt: this.now().toISOString(),
        modifiedAt: this.now().toISOString(),
      });
    }
    return this.saveProposal({
      ...proposal,
      data: clean,
      edited: true,
      uses: this.usesIn(clean, proposal.uses),
    });
  }

  /** Compare again: take the entry as it is now as the proposal's base, so it can be approved. */
  async refreshProposal(id: string): Promise<Proposal> {
    const proposal = this.pending(id);
    if (!proposal.targetId) return proposal;
    const current = await this.current(proposal.collection as EntryCollection, proposal.targetId);
    return this.saveProposal({ ...proposal, baseModifiedAt: String(current.modifiedAt) });
  }

  /**
   * Apply an approved proposal through the write path and record the approval
   * on the proposal, in one transaction (ED-7).
   * A proposal whose entry changed after it was made is refused: the person
   * has not seen the change against the entry as it is now.
   */
  async applyProposal(id: string): Promise<Proposal> {
    const proposal = this.pending(id);
    if (proposal.op === 'listAdd') return this.applyListAdd(proposal);
    await this.bulkGuard('approved proposal');
    const c = proposal.collection as EntryCollection;
    this.assertCollection(c);
    const minted = this.mintFor(proposal);
    const data = minted.data;
    let change: Change;
    if (proposal.op === 'create') {
      change = this.buildCreate(c, { ...data, _id: proposal.targetId ?? data._id });
    } else {
      const prior = await this.current(c, String(proposal.targetId));
      if (proposal.baseModifiedAt !== null && prior.modifiedAt !== proposal.baseModifiedAt) {
        throw new RepositoryError(
          'This entry changed after the proposal was made, so it was not approved. Compare again to see the proposal against the entry as it is now.',
        );
      }
      change =
        proposal.op === 'update'
          ? this.buildUpdate(c, prior, data)
          : this.buildSoftDelete(c, prior);
    }
    const decided: Proposal = {
      ...proposal,
      state: 'approved',
      decidedAt: this.now().toISOString(),
      appliedEntryId: change.next._id,
      data,
    };
    await this.commit(
      [change],
      async (session) => {
        const res = await this.proposals().replaceOne({ _id: id, state: 'pending' }, decided, {
          session,
        });
        if (res.matchedCount !== 1) throw new RepositoryError('This proposal was already decided.');
        await this.saveDecided(minted.decided, session);
      },
      minted.lists,
    );
    for (const p of minted.decided) this.model.put('proposals', p as unknown as StoredDoc);
    this.model.put('proposals', decided as unknown as StoredDoc);
    this.emitter.emit('proposals');
    return decided;
  }

  async rejectProposal(id: string): Promise<Proposal> {
    const proposal = this.proposal(id);
    if (proposal.state !== 'pending') {
      throw new RepositoryError(`This proposal is already ${proposal.state}.`);
    }
    const decided: Proposal = {
      ...proposal,
      state: 'rejected',
      decidedAt: this.now().toISOString(),
    };
    await this.withRev(async (session) => {
      const res = await this.proposals().replaceOne({ _id: id, state: 'pending' }, decided, {
        session,
      });
      if (res.matchedCount !== 1) throw new RepositoryError('This proposal was already decided.');
    });
    this.model.put('proposals', decided as unknown as StoredDoc);
    this.emitter.emit('proposals');
    return decided;
  }

  // ---------- backup settings (BK-1) ----------

  /** How many snapshots to keep; 30 unless the person changed it. */
  snapshotKeep(): number {
    const doc = this.model.get('meta', SNAPSHOT_SETTINGS_ID);
    return typeof doc?.keep === 'number' && doc.keep >= 1 ? Math.floor(doc.keep) : 30;
  }

  async setSnapshotKeep(keep: number): Promise<number> {
    if (!Number.isInteger(keep) || keep < 1 || keep > 1000) {
      throw new RepositoryError('Keep between 1 and 1000 snapshots.');
    }
    await this.writeMeta({ _id: SNAPSHOT_SETTINGS_ID, keep });
    return keep;
  }

  /** Tell views that the whole bible was replaced, after a restore or a file import. */
  announceReload(message: string): void {
    this.emitter.emit('reload', message, false);
  }

  /** The bible was read again; `elsewhere` when it was because it changed somewhere else (PH-8). */
  onReload(listener: (message: string, elsewhere: boolean) => void): () => void {
    this.emitter.on('reload', listener);
    return () => this.emitter.off('reload', listener);
  }

  // ---------- A58: rev, one number per bible (PH-6 to PH-9) ----------

  /** The `rev` this process has caught up to. */
  get rev(): number {
    return this.revs.current;
  }

  /** The read model was (re)loaded after `rev` read this number. */
  loadedAt(rev: number): void {
    this.revs.loadedAt(rev);
  }

  /**
   * PH-6: a write outside the entries (a setting, a proposal, a saved Claude
   * run, the scene outline) and the raise of `rev` it makes, in one
   * transaction: both land or neither does, so a write is never reported as
   * unsaved when it was saved, and the other client always sees it.
   */
  async withRev<T>(write: (session: ClientSession) => Promise<T>): Promise<T> {
    return this.tracked(async () => {
      let rev = 0;
      const out = await this.transact(async (session) => {
        const result = await write(session);
        rev = await raiseRev(this.bible, session);
        return result;
      });
      this.revs.wrote(rev);
      return out;
    });
  }

  /** Writes that raise `rev` and have not yet noted the number they made. */
  private readonly writing = new Set<Promise<unknown>>();

  /** PH-8: run a write that raises `rev`, so a freshen can wait until its number is noted. */
  private tracked<T>(write: () => Promise<T>): Promise<T> {
    const p = write();
    this.writing.add(p);
    const done = () => this.writing.delete(p);
    p.then(done, done);
    return p;
  }

  private freshening: Promise<boolean> | null = null;

  /**
   * PH-7, PH-8: read `rev` (one small read). When it is not a number this
   * process loaded or wrote, read the bible again, rebuild the search index,
   * tell every view what changed, and answer true. One at a time.
   */
  freshen(): Promise<boolean> {
    const inFlight = this.freshening;
    if (inFlight) {
      // PH-8: the one in flight may have read rev before a write that landed since, so one more
      // check runs after it; every caller that joins meanwhile shares that one.
      this.followUp ??= inFlight
        .then(
          () => undefined,
          () => undefined,
        )
        .then(() => {
          this.followUp = null;
          return this.freshen();
        });
      const followUp = this.followUp;
      return inFlight.then(
        async (moved) => (await followUp) || moved,
        () => followUp,
      );
    }
    const run = this.freshenOnce().finally(() => {
      if (this.freshening === run) this.freshening = null;
    });
    this.freshening = run;
    return run;
  }

  private followUp: Promise<boolean> | null = null;

  private async freshenOnce(): Promise<boolean> {
    // PH-8: never read rev while one of this process's writes may have committed but not yet
    // noted its number, or that write would read as one made somewhere else.
    const settledRev = async (tries: number): Promise<number> => {
      while (this.writing.size) await Promise.allSettled([...this.writing]);
      const n = await readRev(this.bible);
      return this.writing.size && tries < 5 ? settledRev(tries + 1) : n;
    };
    const stored = await settledRev(0);
    if (this.revs.settled(stored)) return false;
    const before = this.model.copy();
    await this.model.load(this.bible);
    this.index.rebuild(this.model);
    this.revs.loadedAt(stored);
    this.announceChanges(before);
    this.emitter.emit('reload', ELSEWHERE_MESSAGE, true);
    return true;
  }

  /** After a reload from elsewhere, the same events a write here sends, for what differs. */
  private announceChanges(before: Map<string, Map<string, StoredDoc>>): void {
    const after = this.model.copy();
    const signals = new Set<string>();
    for (const name of new Set([...before.keys(), ...after.keys()])) {
      const was = before.get(name) ?? new Map<string, StoredDoc>();
      const now = after.get(name) ?? new Map<string, StoredDoc>();
      const changed: { id: string; op: ChangeEvent['op'] }[] = [];
      for (const [id, doc] of now) {
        const old = was.get(id);
        if (!old) changed.push({ id, op: 'create' });
        else if (JSON.stringify(old) !== JSON.stringify(doc)) {
          const op =
            !old.deletedAt && doc.deletedAt
              ? 'softDelete'
              : old.deletedAt && !doc.deletedAt
                ? 'restore'
                : 'update';
          changed.push({ id, op });
        }
      }
      for (const id of was.keys()) if (!now.has(id)) changed.push({ id, op: 'purge' });
      if (!changed.length) continue;
      if (isEntryCollection(name) || name === NOTEBOOK_COLLECTION) {
        for (const c of changed) {
          this.emitter.emit('change', {
            bible: this.bible.id,
            collection: name,
            id: c.id,
            op: c.op,
          } satisfies ChangeEvent);
        }
      } else if (name === 'lists' || name === 'proposals') signals.add(name);
      else if (name === 'meta') {
        for (const c of changed) {
          if (c.id === REV_META_ID) continue;
          // Every other meta document: its own setter's event, else the settings event.
          signals.add(
            Object.hasOwn(META_SIGNALS, c.id) ? (META_SIGNALS[c.id] as string) : 'settings',
          );
        }
      }
    }
    for (const signal of signals) this.emitter.emit(signal);
  }

  // ---------- story time (TM-3, stored in meta, never an entry) ----------

  /** The current story time, or null when none is set. */
  storyTime(): StoryTimeValue | null {
    const doc = this.model.get('meta', STORY_TIME_ID);
    if (!doc || typeof doc.year !== 'number') return null;
    const r = StoryTimeValue.safeParse({
      year: doc.year,
      ...(typeof doc.month === 'number' ? { month: doc.month } : {}),
      ...(typeof doc.month === 'number' && typeof doc.day === 'number' ? { day: doc.day } : {}),
      ...(typeof doc.chapterId === 'string' ? { chapterId: doc.chapterId } : {}),
      ...(typeof doc.chapterId === 'string' && typeof doc.strandId === 'string'
        ? { strandId: doc.strandId }
        : {}),
    });
    return r.success ? r.data : { year: doc.year };
  }

  /** Set or clear the story time. It writes only the meta document, never an entry (TM-5). */
  async setStoryTime(value: StoryTimeValue | null): Promise<StoryTimeValue | null> {
    if (value === null) await this.writeMeta(null, STORY_TIME_ID);
    else await this.writeMeta({ _id: STORY_TIME_ID, ...StoryTimeValue.parse(value) });
    this.emitter.emit('storyTime');
    return this.storyTime();
  }

  /**
   * TM-5: promote a year into one chapter strand, an explicit action the
   * person confirms after seeing the change (ED-7). It goes through the one
   * write path. Refused when the chapter changed after
   * the person saw the change.
   */
  async setStrandYear(
    chapterId: string,
    strandId: string,
    year: number,
    baseModifiedAt: string,
  ): Promise<StoredDoc> {
    const prior = await this.current('chapters', chapterId);
    if (prior.modifiedAt !== baseModifiedAt) {
      throw new RepositoryError(
        'This chapter changed after you saw the change, so nothing was written. Look at the change again.',
      );
    }
    const strands = (Array.isArray(prior.strands) ? prior.strands : []) as object[];
    const shifted = shiftStrand(strands, strandId, year);
    if (!shifted) throw new RepositoryError('That strand is no longer in this chapter.');
    const { next } = shifted;
    const change = this.buildUpdate('chapters', prior, { strands: next });
    await this.commit([change]);
    return change.next;
  }

  /**
   * WE-2: give a new bible its default eras, copied from the `eraDefaults`
   * list into era state entries through the write path. Does nothing when
   * the bible already has eras, in the trash or not.
   */
  async seedDefaultEras(): Promise<number> {
    if (this.model.all('eraStates').length > 0) return 0;
    const list = this.model.get('lists', 'eraDefaults') as ListDoc | undefined;
    const ranges = (list?.items ?? [])
      .map(eraRangeFromItem)
      .filter((r): r is NonNullable<typeof r> => r !== null);
    if (!ranges.length) return 0;
    const changes = ranges.map((r) => ({
      ...this.buildCreate('eraStates', {
        title: r.name,
        name: r.name,
        startYear: r.startYear,
        endYear: r.endYear,
      }),
      note: 'Default era for a new bible',
    }));
    await this.commit(changes);
    return changes.length;
  }

  // Plot reorder (PL-3) and romanization settings (GL-1).

  /**
   * Change the order fields of several chapters in one transaction (PL-3).
   * Each patch carries only a chapter's reading order and part; story years
   * are never touched.
   */
  async reorder(
    collection: 'chapters',
    patches: { id: string; patch: Record<string, unknown> }[],
  ): Promise<StoredDoc[]> {
    const allowed = ['readingOrder', 'partId'];
    const changes: Change[] = [];
    for (const m of patches) {
      const stray = Object.keys(m.patch).filter((k) => !allowed.includes(k));
      if (stray.length) {
        throw new RepositoryError(`A reorder may only change ${allowed.join(' and ')}.`);
      }
      const prior = await this.current(collection, m.id);
      changes.push(this.buildUpdate(collection, prior, m.patch));
    }
    if (changes.length) await this.commit(changes);
    return changes.map((c) => c.next);
  }

  /**
   * One romanization system per language (GL-1). This is a settings write, in
   * the same class as the story time and the tree layout: it is stored in the
   * `meta` collection, is not an entry, and so has no undo step. Changing it is one visible action on the Romanization screen
   * that can be changed back there. Every settings write goes through
   * `writeMeta`, the one place that touches `meta`.
   */
  romanizationSettings(): RomanizationSettings {
    return settingsFromMeta(this.model.get('meta', ROMANIZATION_META_ID));
  }

  async setRomanization(
    languageId: string,
    systemId: string | null,
  ): Promise<RomanizationSettings> {
    const languages = this.model.get('lists', 'languages') as ListDoc | undefined;
    const systems = this.model.get('lists', 'romanizationSystems') as ListDoc | undefined;
    if (!languages?.items.some((i) => i.id === languageId)) {
      throw new RepositoryError('That language is not in the Languages list.');
    }
    if (systemId !== null && !systems?.items.some((i) => i.id === systemId)) {
      throw new RepositoryError('That romanization system is not in the list.');
    }
    // An empty string records "no system" so the default does not apply.
    const next = { ...this.romanizationSettings(), [languageId]: systemId ?? '' };
    await this.writeMeta({ _id: ROMANIZATION_META_ID, systems: next });
    // Glossary warnings depend on this, so views reload.
    this.emitter.emit('lists');
    return next;
  }

  /** Stored tree positions keyed by character ID (FT-10), or null when none are stored. */
  treePositions(): Record<string, { x: number; y: number; loose?: boolean }> | null {
    const doc = this.model.get('meta', TREE_LAYOUT_ID);
    const p = doc?.positions;
    return p && typeof p === 'object'
      ? (p as Record<string, { x: number; y: number; loose?: boolean }>)
      : null;
  }

  /**
   * Save the tree positions. Layout is not an entry. Undo of a
   * move is a renderer command that writes back through here (ED-3), and the
   * tree reloads on the change event either way.
   */
  async setTreePositions(
    positions: Record<string, { x: number; y: number; loose?: boolean }>,
  ): Promise<void> {
    await this.writeMeta({ _id: TREE_LAYOUT_ID, positions });
    this.emitter.emit('tree');
  }

  /** The tree's stored positions changed (FT-11). */
  onTreeChange(listener: () => void): () => void {
    this.emitter.on('tree', listener);
    return () => this.emitter.off('tree', listener);
  }

  // ---------- scene outline (PL-5, A36: meta for the current state, its own collection for versions) ----------

  /** The scene outline: one bulleted text per bible, the chapters' breaks, the scenes' years, and when it was last saved. */
  sceneOutline(): SceneOutlineDoc {
    const doc = this.model.get('meta', SCENE_OUTLINE_ID);
    return {
      text: sceneOutlineText(doc),
      breaks: sceneBreaks(doc),
      years: sceneYears(doc),
      modifiedAt: doc && typeof doc.modifiedAt === 'string' ? doc.modifiedAt : null,
    };
  }

  private sceneVersions() {
    return this.bible.collection<SceneVersionDoc>(SCENE_VERSIONS_COLLECTION);
  }

  /**
   * Replace the scene outline. The current state is the meta document; every
   * change also lands in a version: the latest one when it opened no more than
   * `outlineVersionDays` days ago, else a new one (`newVersion` forces a new one). An
   * outline written before versioning gets its old state as the first version
   * the first time it changes, so nothing is lost. Never an entry: no undo step.
   */
  async setSceneOutline(
    text: string,
    opts: {
      newVersion?: boolean;
      breaks?: SceneBreaks;
      years?: SceneYears;
      /** A58 (PH-10): the outline's `modifiedAt` the writer read (null: none stored); else `EntryMoved`. */
      expectModifiedAt?: string | null;
    } = {},
  ): Promise<SceneOutlineDoc> {
    const prev = this.sceneOutline();
    const clean = sceneYears({ years: opts.years ?? {} });
    const cleanBreaks = sceneBreaks({ breaks: opts.breaks ?? {} });
    const changed =
      prev.text !== text || !sameYears(prev.years, clean) || !sameBreaks(prev.breaks, cleanBreaks);
    const now = this.now();
    const iso = now.toISOString();
    const doc: StoredDoc = {
      _id: SCENE_OUTLINE_ID,
      text,
      breaks: cleanBreaks,
      years: clean,
      modifiedAt: iso,
    };
    const days = this.bibleSettings().numbers.outlineVersionDays;
    // PH-6: the version, the outline and `rev` land together.
    await this.withRev(async (session) => {
      if (opts.expectModifiedAt !== undefined) {
        const stored = await this.bible
          .collection<StoredDoc>('meta')
          .findOne({ _id: SCENE_OUTLINE_ID }, { session });
        const at = typeof stored?.modifiedAt === 'string' ? stored.modifiedAt : null;
        if (at !== opts.expectModifiedAt) throw new EntryMoved();
      }
      if (changed) {
        const versions = this.sceneVersions();
        let last = await versions.find({}, { session }).sort({ at: -1 }).limit(1).next();
        if (
          !last &&
          prev.modifiedAt !== null &&
          (prev.text !== '' || Object.keys(prev.breaks).length)
        ) {
          last = {
            _id: newId(),
            at: prev.modifiedAt,
            until: prev.modifiedAt,
            text: prev.text,
            breaks: prev.breaks,
            years: prev.years,
          };
          await versions.insertOne(last, { session });
        }
        if (last && !startsNewVersion(last.at, now, opts.newVersion ?? false, days)) {
          await versions.updateOne(
            { _id: last._id },
            { $set: { text, breaks: cleanBreaks, years: clean, until: iso } },
            { session },
          );
        } else {
          await versions.insertOne(
            { _id: newId(), at: iso, until: iso, text, breaks: cleanBreaks, years: clean },
            { session },
          );
        }
      }
      await this.bible
        .collection<StoredDoc>('meta')
        .replaceOne({ _id: SCENE_OUTLINE_ID }, doc, { session, upsert: true });
    });
    this.model.put('meta', doc);
    return this.sceneOutline();
  }

  /** The versions, newest first, without their text. */
  async sceneOutlineVersions(): Promise<
    { id: string; at: string; until: string; scenes: number; chars: number }[]
  > {
    const docs = await this.sceneVersions().find().sort({ at: -1 }).toArray();
    return docs.map((d) => ({
      id: d._id,
      at: d.at,
      until: d.until,
      scenes: sceneCount(sceneOutlineText(d)),
      chars: sceneOutlineText(d).length,
    }));
  }

  async sceneOutlineVersion(id: string): Promise<{
    id: string;
    at: string;
    until: string;
    scenes: number;
    chars: number;
    text: string;
    breaks: SceneBreaks;
    years: SceneYears;
  }> {
    const d = await this.sceneVersions().findOne({ _id: id });
    if (!d) throw new Error('That version of the scene outline is gone.');
    const text = sceneOutlineText(d);
    return {
      id: d._id,
      at: d.at,
      until: d.until,
      scenes: sceneCount(text),
      chars: text.length,
      text,
      breaks: sceneBreaks(d),
      years: sceneYears(d),
    };
  }

  /** Make a version current again, as a new version, so the step back is itself restorable. */
  async restoreSceneOutline(id: string) {
    const v = await this.sceneOutlineVersion(id);
    return this.setSceneOutline(v.text, { newVersion: true, breaks: v.breaks, years: v.years });
  }

  /**
   * Settings writes (story time, tree layout, romanization choices): a single
   * `meta` document, replaced or removed, with the read model kept in step.
   * They are not entries (ARCHITECTURE rule 5 covers entries).
   */
  private async writeMeta(doc: StoredDoc | null, removeId?: string): Promise<void> {
    const meta = this.bible.collection<StoredDoc>('meta');
    if (doc === null) {
      const id = removeId as string;
      await this.withRev((session) => meta.deleteOne({ _id: id }, { session }));
      this.model.remove('meta', id);
      return;
    }
    await this.withRev((session) =>
      meta.replaceOne({ _id: doc._id }, doc, { session, upsert: true }),
    );
    this.model.put('meta', doc);
  }

  // ---------- brief settings (SB-2 window, SB-6 budget), stored in meta ----------

  /**
   * The brief window in years before the story year and the size budget in
   * characters, or their defaults (3, 40,000; A33). A47 (IP-11): the window is
   * the bible's `numbers.windowBefore`, the one world window every screen reads.
   */
  briefSettings(): { window: number; budget: number } {
    const doc = this.model.get('meta', BRIEF_SETTINGS_ID);
    const int = (v: unknown, min: number, max: number, d: number) =>
      typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : d;
    return {
      window: this.bibleSettings().numbers.windowBefore,
      budget: int(doc?.budget, 0, 10_000_000, 40_000),
    };
  }

  /** Brief settings writes run one after another, so each merges onto the one before it. */
  private briefQueue: Promise<unknown> = Promise.resolve();

  /** A settings write, like the story time: the meta document only. */
  setBriefSettings(next: {
    window?: number;
    budget?: number;
  }): Promise<{ window: number; budget: number }> {
    // Two quick changes (the window, then the budget) must not each merge onto the old value.
    const run = this.briefQueue.then(() => this.writeBriefSettings(next));
    this.briefQueue = run.catch(() => undefined);
    return run;
  }

  private async writeBriefSettings(next: {
    window?: number;
    budget?: number;
  }): Promise<{ window: number; budget: number }> {
    const merged = { ...this.briefSettings(), ...next };
    if (!Number.isInteger(merged.window) || merged.window < 0 || merged.window > 200) {
      throw new RepositoryError('The brief window is a whole number of years from 0 to 200.');
    }
    if (!Number.isInteger(merged.budget) || merged.budget < 0 || merged.budget > 10_000_000) {
      throw new RepositoryError(
        'The size budget is a whole number of characters from 0 to 10,000,000.',
      );
    }
    await this.writeMeta({ _id: BRIEF_SETTINGS_ID, budget: merged.budget });
    if (merged.window !== this.bibleSettings().numbers.windowBefore) {
      await this.writeBibleSettings({ numbers: { windowBefore: merged.window } });
    }
    return this.briefSettings();
  }

  onStoryTimeChange(listener: () => void): () => void {
    this.emitter.on('storyTime', listener);
    return () => this.emitter.off('storyTime', listener);
  }

  // ---------- community descriptions (A41: meta, keyed by the community list item) ----------

  /** What each community is like overall, by community ID; a community with no description is absent. */
  communityNotes(): Record<string, string> {
    const doc = this.model.get('meta', COMMUNITY_NOTES_ID);
    const notes = doc?.notes;
    const out: Record<string, string> = {};
    if (notes && typeof notes === 'object') {
      for (const [id, text] of Object.entries(notes as Record<string, unknown>)) {
        if (typeof text === 'string' && text !== '') out[id] = text;
      }
    }
    return out;
  }

  /** Set or clear a community's description. The lists event reloads the screens that show it. */
  async setCommunityNote(communityId: string, text: string): Promise<Record<string, string>> {
    const list = this.model.get('lists', 'communities') as ListDoc | undefined;
    if (!list?.items.some((i) => i.id === communityId)) {
      throw new RepositoryError('That community is not in the Communities list.');
    }
    const clean = text.trim();
    const notes = Object.fromEntries(
      Object.entries(this.communityNotes()).filter(([id]) => id !== communityId),
    );
    if (clean) notes[communityId] = clean;
    await this.writeMeta({ _id: COMMUNITY_NOTES_ID, notes });
    this.emitter.emit('lists');
    return this.communityNotes();
  }

  // ---------- a47-guard: Claude's instructions (IP-15), housekeeping (IP-16), list items in proposals (IP-17), the manuscript lock (IP-18) ----------

  /** IP-15: the writer's instructions per Claude feature, from `meta`; a feature left out uses its default. */
  claudeInstructions(): Partial<Record<ClaudeFeature, string>> {
    const texts = this.model.get('meta', CLAUDE_INSTRUCTIONS_ID)?.texts;
    const out: Partial<Record<ClaudeFeature, string>> = {};
    if (!texts || typeof texts !== 'object') return out;
    for (const f of CLAUDE_FEATURES) {
      const t = (texts as Record<string, unknown>)[f];
      if (typeof t === 'string' && t.trim()) out[f] = t;
    }
    return out;
  }

  /**
   * IP-15: set one feature's instructions, or reset it to the default with
   * null or blank text. A settings write like the brief settings: the meta
   * document only; undo is a renderer command.
   */
  async setClaudeInstructions(
    feature: ClaudeFeature,
    text: string | null,
  ): Promise<Partial<Record<ClaudeFeature, string>>> {
    if (!CLAUDE_FEATURES.includes(feature)) {
      throw new RepositoryError(`There is no Claude feature called ${String(feature)}.`);
    }
    const clean = (text ?? '').trim();
    if (clean.length > CLAUDE_INSTRUCTIONS_MAX) {
      throw new RepositoryError(
        `Instructions are at most ${CLAUDE_INSTRUCTIONS_MAX.toLocaleString('en-US')} characters.`,
      );
    }
    const texts: Partial<Record<ClaudeFeature, string>> = Object.fromEntries(
      Object.entries(this.claudeInstructions()).filter(([f]) => f !== feature),
    );
    if (clean) texts[feature] = clean;
    await this.writeMeta({ _id: CLAUDE_INSTRUCTIONS_ID, texts });
    return this.claudeInstructions();
  }

  /**
   * IP-16: delete one entry in the trash forever, in one transaction. Not an undo step (the A40 rule): a
   * snapshot is taken first instead (BK-1). Links to it from other entries are
   * left as they are, and the warnings report them as missing.
   */
  async purge(c: EntryCollection, id: string): Promise<PurgeCounts> {
    this.assertCollection(c);
    const prior = await this.current(c, id);
    if (!prior.deletedAt) throw new RepositoryError(PURGE_NOT_IN_TRASH);
    await this.bulkGuard('delete forever');
    return this.purgeAll([{ collection: c, id }]);
  }

  /** IP-16: delete every entry in the trash forever, in one transaction. */
  async emptyTrash(): Promise<PurgeCounts> {
    const items = this.trash().map((t) => ({ collection: t.collection, id: t.entry._id }));
    // A55 (NB-6): the notebook pages the phone deleted go with the rest.
    const pages = this.notebookPages({ onlyDeleted: true }).map((p) => p._id);
    if (!items.length && !pages.length) return { entries: 0 };
    await this.bulkGuard('empty trash');
    return this.purgeAll(items, pages);
  }

  private async purgeAll(
    items: { collection: EntryCollection; id: string }[],
    notebookIds: string[] = [],
  ): Promise<PurgeCounts> {
    const counts: PurgeCounts = { entries: 0 };
    const purgedQuestions = items
      .filter((it) => it.collection === 'openQuestions')
      .map((it) => it.id);
    const held = this.bridgeQuestionIds();
    const heldDoc: StoredDoc | null = purgedQuestions.some((id) => !held.has(id))
      ? {
          ...(this.model.get('meta', BRIDGE_META_ID) ?? {}),
          _id: BRIDGE_META_ID,
          questionIds: [...new Set([...held, ...purgedQuestions])].sort(),
        }
      : null;
    // PH-8: a freshen waits for this write, so it never reads its number before it is noted.
    await this.tracked(async () => {
      let rev = 0;
      await this.transact(async (session) => {
        // A retried transaction counts again from nothing.
        counts.entries = 0;
        if (notebookIds.length) {
          const gone = await this.bible
            .collection<StoredDoc>(NOTEBOOK_COLLECTION)
            .deleteMany({ _id: { $in: notebookIds }, deletedAt: { $type: 'string' } } as Document, {
              session,
            });
          if (gone.deletedCount !== notebookIds.length) {
            throw new RepositoryError(
              'A notebook page left the trash while it was being deleted, so nothing was deleted. Look at the trash again.',
            );
          }
          counts.entries += gone.deletedCount;
        }
        const byCollection = new Map<EntryCollection, string[]>();
        for (const it of items) {
          byCollection.set(it.collection, [...(byCollection.get(it.collection) ?? []), it.id]);
        }
        for (const [collection, ids] of byCollection) {
          const gone = await this.collection(collection).deleteMany(
            { _id: { $in: ids }, deletedAt: { $type: 'string' } } as Document,
            { session },
          );
          if (gone.deletedCount !== ids.length) {
            throw new RepositoryError(
              'An entry left the trash while it was being deleted, so nothing was deleted. Look at the trash again.',
            );
          }
          counts.entries += gone.deletedCount;
        }
        // A56 (FN-7): a question deleted forever is never made again from the phone's page.
        if (heldDoc) {
          await this.bible
            .collection<StoredDoc>('meta')
            .replaceOne({ _id: BRIDGE_META_ID }, heldDoc, { session, upsert: true });
        }
        rev = await raiseRev(this.bible, session);
        await this.options.midTransaction?.(session);
      });
      this.revs.wrote(rev);
    });
    if (heldDoc) this.model.put('meta', heldDoc);
    for (const it of items) {
      this.model.remove(it.collection, it.id);
      this.index.remove(it.collection, it.id);
    }
    for (const id of notebookIds) {
      this.model.remove(NOTEBOOK_COLLECTION, id);
      this.index.remove(NOTEBOOK_COLLECTION, id);
    }
    for (const it of [
      ...items,
      ...notebookIds.map((id) => ({
        collection: NOTEBOOK_COLLECTION as typeof NOTEBOOK_COLLECTION,
        id,
      })),
    ]) {
      this.emitter.emit('change', {
        bible: this.bible.id,
        collection: it.collection,
        id: it.id,
        op: 'purge',
      } satisfies ChangeEvent);
    }
    return counts;
  }

  // ---------- A55: notebook pages from the phone (NB-4 to NB-8) ----------

  /** The notebook pages, live ones unless asked; read-only everywhere but `applyNotebook`. */
  notebookPages(opts: { includeDeleted?: boolean; onlyDeleted?: boolean } = {}): NotebookPage[] {
    return (this.model.all(NOTEBOOK_COLLECTION) as unknown as NotebookPage[]).filter((p) =>
      opts.onlyDeleted ? Boolean(p.deletedAt) : opts.includeDeleted || !p.deletedAt,
    );
  }

  notebookPage(id: string): NotebookPage | undefined {
    return this.model.get(NOTEBOOK_COLLECTION, id) as unknown as NotebookPage | undefined;
  }

  /**
   * A55 (NB-4, NB-6): write what a bridge pull found, in one transaction:
   * each page put whole (its links read again) and each page the phone
   * deleted moved to the trash. This is the only write to `notebookPages`:
   * no IPC channel, no proposal and no undo step reaches it, because the
   * desktop copy follows the phone. Returns how many pages changed.
   */
  async applyNotebook(
    ops: readonly NotebookOp[],
    /** A page that fails the schema is skipped, never the batch, and named here. */
    onSkip: (id: string, reason: string) => void = () => undefined,
  ): Promise<number> {
    if (!ops.length) return 0;
    const at = this.now().toISOString();
    const changes: { prior: StoredDoc | null; next: StoredDoc; op: ChangeOp }[] = [];
    const seen = new Set<string>();
    for (const o of ops) {
      const id = o.op === 'put' ? o.page._id : o.id;
      if (seen.has(id))
        throw new RepositoryError(`One pull changes the notebook page ${id} twice.`);
      seen.add(id);
      const prior = this.model.get(NOTEBOOK_COLLECTION, id) ?? null;
      let next: unknown;
      let op: ChangeOp;
      if (o.op === 'put') {
        next = {
          ...o.page,
          createdAt: prior ? prior.createdAt : at,
          modifiedAt: prior ? this.stamp(prior) : at,
        };
        op = !prior ? 'create' : prior.deletedAt ? 'restore' : 'update';
      } else {
        if (!prior || prior.deletedAt) continue;
        const stamp = this.stamp(prior);
        next = { ...prior, sig: o.sig, deletedAt: stamp, modifiedAt: stamp };
        op = 'softDelete';
      }
      const r = NotebookPage.safeParse(next);
      if (!r.success) {
        onSkip(id, z.prettifyError(r.error));
        continue;
      }
      changes.push({ prior, next: r.data as unknown as StoredDoc, op });
    }
    if (!changes.length) return 0;
    const target = this.bible.collection<StoredDoc>(NOTEBOOK_COLLECTION);
    // PH-8: a freshen waits for this write, so it never reads its number before it is noted.
    await this.tracked(async () => {
      let rev = 0;
      await this.transact(async (session) => {
        for (const ch of changes) {
          if (!ch.prior) {
            await target.insertOne(ch.next, { session });
            continue;
          }
          const res = await target.replaceOne(
            { _id: ch.prior._id, modifiedAt: ch.prior.modifiedAt } as Document,
            ch.next,
            { session },
          );
          if (res.matchedCount !== 1) {
            throw new RepositoryError(
              'A notebook page changed somewhere else. The next pull reads it again.',
            );
          }
        }
        rev = await raiseRev(this.bible, session);
        await this.options.midTransaction?.(session);
      });
      this.revs.wrote(rev);
    });
    for (const ch of changes) {
      this.model.put(NOTEBOOK_COLLECTION, ch.next);
      this.index.upsert(NOTEBOOK_COLLECTION, ch.next);
    }
    for (const ch of changes) {
      this.emitter.emit('change', {
        bible: this.bible.id,
        collection: NOTEBOOK_COLLECTION,
        id: ch.next._id,
        op: ch.op,
      } satisfies ChangeEvent);
    }
    return changes.length;
  }

  /**
   * A55 (NB-2, plan question 6): when this bible was first given to the
   * phone, in milliseconds, kept in the `meta` document `bridge`. The pocket
   * carries decided questions changed after it. Null before the first time.
   */
  bridgeSince(): number | null {
    const doc = this.model.get('meta', BRIDGE_META_ID);
    return typeof doc?.since === 'number' ? doc.since : null;
  }

  /** A56 (FN-3, FN-4): the tray's marks, kept in the `meta` document `notebookTray`. */
  trayMarks(): TrayMarks {
    const doc = this.model.get('meta', TRAY_META_ID);
    const keys = (v: unknown): string[] =>
      Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : [];
    return { dismissed: keys(doc?.dismissed), filed: keys(doc?.filed), sent: keys(doc?.sent) };
  }

  /**
   * A56 (FN-3, FN-4, FN-6): mark facts of the tray dismissed, filed or sent,
   * or clear their mark (null, for undo). Not an entry write: the tray's own
   * undo steps call it back.
   */
  setTrayMarks(keys: readonly string[], mark: keyof TrayMarks | null): Promise<TrayMarks> {
    // One at a time: each reads the marks the last one wrote, so two overlapping calls keep both.
    const run = this.trayWrites.then(async () => {
      const next = withMarks(this.trayMarks(), keys, mark);
      await this.writeMeta({ _id: TRAY_META_ID, ...next });
      return next;
    });
    this.trayWrites = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private trayWrites: Promise<void> = Promise.resolve();

  /** A60 (EX-2): the bible's last sitting, kept in the `meta` document `sittings`; null when none. */
  lastSitting(): Sitting | null {
    return readLastSitting(this.model.get('meta', SITTINGS_META_ID));
  }

  /** A60 (EX-2): keep a sitting's counts as the last sitting, replacing the one before. */
  async noteSitting(sitting: Sitting): Promise<void> {
    await this.writeMeta(
      SittingsDoc.parse({ _id: SITTINGS_META_ID, last: Sitting.parse(sitting) }),
    );
  }

  /** A61 (MU-7): every chapter's first album, newest first, from the `meta` document `music`. */
  heardAlbums(): HeardAlbum[] {
    const heard = readHeard(this.model.get('meta', MUSIC_META_ID));
    return [...heard].sort((a, b) => b.at.localeCompare(a.at));
  }

  /** A61 (MU-7): keep a chapter's first album, once; null when that chapter has one already. */
  noteHeard(
    chapterId: string,
    album: { albumUri: string; album: string; artist: string },
    now: Date = new Date(),
  ): Promise<HeardAlbum | null> {
    const run = this.heardWrites.then(async () => {
      const heard = readHeard(this.model.get('meta', MUSIC_META_ID));
      if (heard.some((h) => h.chapterId === chapterId)) return null;
      const entry = HeardAlbum.parse({ chapterId, ...album, at: now.toISOString() });
      await this.writeMeta(MusicDoc.parse({ _id: MUSIC_META_ID, heard: [...heard, entry] }));
      return entry;
    });
    this.heardWrites = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private heardWrites: Promise<void> = Promise.resolve();

  /** A58 U5 (PH-28): the sentences waiting for the desk, kept in the `meta` document `phoneWaits`. */
  phoneWaits(): WaitingLine[] {
    return readWaits(this.model.get('meta', PHONE_WAITS_META_ID));
  }

  /**
   * A58 U5 (PH-28): keep sentences for the desk, and take some back. A new
   * line gets its ID and time here; a line given with its ID (undo of a take
   * back, redo of a keep) comes back as it was. One at a time, as the tray's
   * marks are, so two phones never lose each other's lines. Not an entry
   * write and never a notebook page, so the notebook pull leaves it alone.
   */
  setPhoneWaits(
    add: readonly WaitingInput[],
    drop: readonly string[] = [],
  ): Promise<WaitingLine[]> {
    const run = this.trayWrites.then(async () => {
      const at = this.now().toISOString();
      const lines = add.map((l) =>
        WaitingLine.parse({
          id: l.id ?? newId(),
          text: l.text.trim(),
          year: l.year,
          at: l.at ?? at,
        }),
      );
      const next = nextWaits(this.phoneWaits(), lines, drop, this.trayMarks());
      if ('refused' in next) throw new RepositoryError(next.refused);
      await this.writeMeta(PhoneWaitsDoc.parse({ _id: PHONE_WAITS_META_ID, lines: next.lines }));
      return next.lines;
    });
    this.trayWrites = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** Records the first time; a second call keeps the first. */
  async markBridgeSince(ms: number): Promise<number> {
    const have = this.bridgeSince();
    if (have !== null) return have;
    const doc = this.model.get('meta', BRIDGE_META_ID) ?? { _id: BRIDGE_META_ID };
    await this.writeMeta({ ...doc, _id: BRIDGE_META_ID, since: ms });
    return ms;
  }

  /**
   * A56 (FN-7): every open question ID this bible has held that the phone may
   * still hold a page for: those published in the pocket, made from the
   * phone, or deleted forever. A question page with one of these IDs is never
   * made again. Kept in the `meta` document `bridge`, and carried over a
   * restore or a file import (`replaceBible`).
   */
  bridgeQuestionIds(): Set<string> {
    const doc = this.model.get('meta', BRIDGE_META_ID);
    const ids = Array.isArray(doc?.questionIds) ? doc.questionIds : [];
    return new Set(ids.filter((x): x is string => typeof x === 'string'));
  }

  /** A56 (FN-7): add question IDs to the held set; writes only when one is new. */
  async noteBridgeQuestions(ids: readonly string[]): Promise<void> {
    const have = this.bridgeQuestionIds();
    const fresh = ids.filter((id) => !have.has(id));
    if (!fresh.length) return;
    const doc = this.model.get('meta', BRIDGE_META_ID) ?? { _id: BRIDGE_META_ID };
    await this.writeMeta({
      ...doc,
      _id: BRIDGE_META_ID,
      questionIds: [...have, ...fresh].sort(),
    });
  }

  /**
   * IP-18: a patch that changes the manuscript fields of a chapter is refused
   * unless the importer writes it. A patch that repeats their stored values
   * (a whole entry saved back) is not a change and passes.
   */
  private refuseLocked(
    c: EntryCollection,
    prior: Record<string, unknown>,
    patch: Record<string, unknown>,
  ): void {
    if (lockedTouched(c, prior, patch).length) throw new RepositoryError(MANUSCRIPT_LOCKED);
  }

  /**
   * What a proposal records beyond its kind when it is made: the new list
   * items its values use (IP-17), and, when it touches the manuscript fields,
   * its rejection with the reason (IP-18).
   */
  private proposalGuard(
    input: { op: Proposal['op']; collection: string; data?: Record<string, unknown> },
    target: StoredDoc | undefined,
  ): Partial<Proposal> {
    const data = input.data ?? {};
    const uses = input.op === 'delete' ? [] : this.usesIn(data);
    const touched =
      input.op === 'update' && target
        ? lockedTouched(input.collection as EntryCollection, target, data)
        : input.op === 'create'
          ? (LOCKED_FIELDS[input.collection as EntryCollection] ?? []).filter((k) =>
              Boolean(data[k]),
            )
          : [];
    if (!touched.length) return { uses };
    return {
      uses,
      state: 'rejected',
      decidedAt: this.now().toISOString(),
      refusal: MANUSCRIPT_LOCKED,
    };
  }

  /**
   * IP-17: every new-item ref in a proposal's values, each tied to the proposal
   * that adds it: the newest one still waiting with that ref, which is the one
   * made in the same run, since a run proposes the item before its entries.
   */
  private usesIn(data: unknown, known: Proposal['uses'] = []): Proposal['uses'] {
    const refs = new Set<string>();
    collectRefs(data, refs);
    return [...refs].map((ref) => {
      const kept = known.find((u) => u.ref === ref);
      if (kept) return kept;
      const adds = this.listProposals()
        .filter((p) => p.op === 'listAdd' && p.listAdd?.ref === ref && p.state !== 'rejected')
        .sort((a, b) => b._id.localeCompare(a._id));
      const add = adds.find((p) => p.state === 'pending') ?? adds[0];
      if (!add) {
        throw new RepositoryError(
          `No proposal adds the list item ${ref}. Propose the new item first, then the entries that use it.`,
        );
      }
      return { ref, proposalId: add._id };
    });
  }

  /** IP-17: a proposal to add one item to a list. Nothing in the bible changes. */
  private async proposeListAdd(input: {
    source: Proposal['source'];
    listAdd?: ListAddInput;
    reason?: string;
  }): Promise<Proposal> {
    if (!input.listAdd) throw new RepositoryError('A list item proposal needs the item.');
    const add = { ...input.listAdd, label: input.listAdd.label.trim() };
    if (!(MINTABLE_LISTS as readonly string[]).includes(add.listId)) {
      throw new RepositoryError(
        `New items can be proposed only for communities, event categories, regions and languages, not ${add.listId}.`,
      );
    }
    const list = this.storedList(add.listId);
    if (!add.label) throw new RepositoryError('A list item needs a name.');
    const same = list.items.find((i) => i.label.toLowerCase() === add.label.toLowerCase());
    if (same) {
      throw new RepositoryError(
        `The ${list.label} list already has ${same.label} (ID ${same.id}). Use it instead of adding it again.`,
      );
    }
    if (add.parentId && !list.items.some((i) => i.id === add.parentId)) {
      throw new RepositoryError('The parent item is not in this list.');
    }
    if (!ListRef.safeParse(add.ref).success) {
      throw new RepositoryError('A new list item ref looks like new:jinan.');
    }
    const proposal = Proposal.parse({
      _id: newId(),
      source: input.source,
      op: 'listAdd',
      collection: 'lists',
      targetId: null,
      data: {},
      reason: input.reason ?? '',
      createdAt: this.now().toISOString(),
      listAdd: {
        listId: add.listId,
        label: add.label,
        parentId: add.parentId ?? null,
        ref: add.ref,
      },
    });
    await this.withRev((session) => this.proposals().insertOne(proposal, { session }));
    this.model.put('proposals', proposal as unknown as StoredDoc);
    this.emitter.emit('proposals');
    return proposal;
  }

  /** IP-17: a list item proposal as a field in the diff, for example "Community: + Jinan". */
  private listAddDiff(proposal: Proposal): {
    proposal: Proposal;
    changes: FieldChange[];
    conflict: boolean;
  } {
    const add = proposal.listAdd as ListAddProposal;
    return {
      proposal,
      changes: [{ path: listItemLabel(add.listId), before: null, after: `+ ${add.label}` }],
      conflict: false,
    };
  }

  /** IP-17: a proposal's values as the diff shows them, each new-item ref as "+ Label". */
  private shownRefs(proposal: Proposal, data: Record<string, unknown>): Record<string, unknown> {
    if (!proposal.uses.length) return data;
    const shown = new Map<string, string>();
    for (const u of proposal.uses) {
      const add = this.model.get('proposals', u.proposalId) as unknown as Proposal | undefined;
      if (add?.listAdd) shown.set(u.ref, `+ ${add.listAdd.label}`);
    }
    return replaceRefs(data, shown) as Record<string, unknown>;
  }

  /**
   * IP-17: the new list items an entry proposal needs, made now when their
   * own proposals are still pending (approving the entry approves the item
   * first, in the same transaction), and its values with each ref replaced.
   */
  private mintFor(proposal: Proposal): {
    data: Record<string, unknown>;
    lists: ListDoc[];
    decided: Proposal[];
  } {
    if (!proposal.uses.length) return { data: proposal.data, lists: [], decided: [] };
    const values = new Map<string, string>();
    const lists = new Map<string, ListDoc>();
    const decided: Proposal[] = [];
    for (const u of proposal.uses) {
      const add = this.proposal(u.proposalId);
      const item = add.listAdd as ListAddProposal;
      const list = lists.get(item.listId) ?? this.storedList(item.listId);
      if (add.state === 'rejected') {
        throw new RepositoryError(
          `This proposal uses ${item.label}, a new item for ${list.label} that was rejected. Reject this proposal too, or edit it to use an item the list has.`,
        );
      }
      if (add.state === 'approved') {
        const made = list.items.find((i) => i.id === add.appliedItemId);
        if (!made) {
          throw new RepositoryError(
            `${item.label} is no longer in ${list.label}. Edit this proposal to use an item the list has.`,
          );
        }
        values.set(u.ref, made.id);
        continue;
      }
      const { made, next, existed } = this.mintItem(list, item);
      if (!existed) lists.set(item.listId, next);
      values.set(u.ref, made.id);
      decided.push({
        ...add,
        state: 'approved',
        decidedAt: this.now().toISOString(),
        appliedItemId: made.id,
        appliedItemExisted: existed,
      });
    }
    return {
      data: replaceRefs(proposal.data, values) as Record<string, unknown>,
      lists: [...lists.values()],
      decided,
    };
  }

  /** The item a list item proposal makes, or the item of that name the list already has. */
  private mintItem(
    list: ListDoc,
    add: ListAddProposal,
  ): { made: ListItem; next: ListDoc; existed: boolean } {
    // The same rule as when the item was proposed: a label matches whatever its case.
    const existing = list.items.find((i) => i.label.toLowerCase() === add.label.toLowerCase());
    if (existing) return { made: existing, next: list, existed: true };
    if (add.parentId && !list.items.some((i) => i.id === add.parentId)) {
      throw new RepositoryError(
        `The item ${add.label} was to go under is no longer in ${list.label}. Reject this proposal and add the item in Lists.`,
      );
    }
    const made: ListItem = {
      id: newItemId(list, add.label),
      label: add.label,
      parentId: add.parentId,
    };
    return { made, next: { ...list, items: [...list.items, made] }, existed: false };
  }

  /** IP-17: approve a list item proposal: the item is added and the approval recorded together. */
  private async applyListAdd(proposal: Proposal): Promise<Proposal> {
    await this.bulkGuard('approved proposal');
    const add = proposal.listAdd as ListAddProposal;
    const { made, next, existed } = this.mintItem(this.storedList(add.listId), add);
    const decided: Proposal = {
      ...proposal,
      state: 'approved',
      decidedAt: this.now().toISOString(),
      appliedItemId: made.id,
      appliedItemExisted: existed,
    };
    await this.commit([], (session) => this.saveDecided([decided], session), existed ? [] : [next]);
    this.model.put('proposals', decided as unknown as StoredDoc);
    this.emitter.emit('proposals');
    return decided;
  }

  /** Record approvals made inside a transaction; each must still be pending. */
  private async saveDecided(decided: Proposal[], session: ClientSession): Promise<void> {
    for (const p of decided) {
      const res = await this.proposals().replaceOne({ _id: p._id, state: 'pending' }, p, {
        session,
      });
      if (res.matchedCount !== 1) throw new RepositoryError('This proposal was already decided.');
    }
  }
  // ---------- a47-model: list order and parents, item looks, bible settings, era defaults ----------

  /**
   * A51 (IP-9): a moment's kind the `momentKinds` list does not hold is
   * refused, with the field named. Only a value that changes is checked, so an
   * entry restored from the trash with an item removed since can still be edited.
   */
  private checkVocabulary(c: EntryCollection, doc: StoredDoc, prior: StoredDoc | null): void {
    const fields: [string, string, string][] =
      c === 'moments' ? [['kind', 'momentKinds', 'Kind']] : [];
    for (const [field, listId, label] of fields) {
      const v = doc[field];
      if (typeof v !== 'string' || (prior && prior[field] === v)) continue;
      const list = this.model.get('lists', listId) as ListDoc | undefined;
      if (!list || list.items.some((i) => i.id === v)) continue;
      const message = `${label} ${v} is not in the ${listId} list.`;
      throw new ValidationError(message, [
        { code: 'custom', message, path: [field], input: v } as z.core.$ZodIssue,
      ]);
    }
  }

  /**
   * A47 (IP-8): world events hold region item IDs. A region written by name
   * (an approved proposal, an older backup) becomes the item with that
   * label, and a name the list lacks becomes a new item in the same write. `listUpdates` gains the regions list when it grows.
   */
  private settleRegions(changes: Change[], listUpdates: ListDoc[]): void {
    const at = listUpdates.findIndex((l) => l._id === 'regions');
    const base =
      listUpdates[at] ??
      (this.model.get('lists', 'regions') as ListDoc | undefined) ??
      ({ _id: 'regions', label: 'Regions', items: [] } as ListDoc);
    const items = [...base.items];
    for (const ch of changes) {
      if (ch.collection !== 'worldEvents' || !Array.isArray(ch.next.regions)) continue;
      for (const r of ch.next.regions as unknown[]) {
        const name = typeof r === 'string' ? r.trim() : '';
        if (!name || regionIdsFrom([name], items)[0] !== name) continue;
        if (items.some((i) => i.id === name)) continue;
        items.push({
          id: newItemId({ items }, name),
          label: name,
          parentId: null,
          color: null,
          extra: {},
        });
      }
      ch.next.regions = regionIdsFrom(ch.next.regions, items);
    }
    if (items.length === base.items.length) return;
    const grown = { ...base, items };
    if (at >= 0) listUpdates[at] = grown;
    else listUpdates.push(grown);
  }

  /** An item's colour and extra values, checked for its list. */
  private itemLook(
    listId: string,
    look: { color: string | null; extra: Record<string, string | number> },
  ): { color: string | null; extra: Record<string, string | number> } {
    if (look.color !== null && !HexColor.safeParse(look.color).success) {
      throw new RepositoryError('A colour is a hex value such as #2a78d6.');
    }
    const extra = { ...look.extra };
    if (listId === 'ageGroups') {
      for (const k of ['from', 'to'] as const) {
        const v = extra[k];
        if (v !== undefined && (typeof v !== 'number' || !Number.isInteger(v) || v < 0)) {
          throw new RepositoryError(
            'An age group starts and ends at a whole number of years of age.',
          );
        }
      }
      if (typeof extra.from === 'number' && typeof extra.to === 'number' && extra.to < extra.from) {
        throw new RepositoryError('An age group ends at or after the age it starts.');
      }
    }
    return { color: look.color ? look.color.toLowerCase() : null, extra };
  }

  /** A stored list that is not derived, for the writes below. */
  private editableList(listId: string): ListDoc {
    if (isDerived(listId)) {
      throw new RepositoryError('Items in this list come from the entries themselves.');
    }
    return this.storedList(listId);
  }

  /**
   * IP-8: move an item to `index` in the stored order, the order every list
   * and select shows. Returns where it was and where it went, for undo.
   */
  async moveListItem(
    listId: string,
    itemId: string,
    index: number,
  ): Promise<{ from: number; to: number }> {
    const list = this.editableList(listId);
    const from = list.items.findIndex((i) => i.id === itemId);
    const items = moveItem(list.items, itemId, index);
    if (from < 0 || !items) {
      throw new RepositoryError(`The ${list.label} list has no item ${itemId}.`);
    }
    const to = items.findIndex((i) => i.id === itemId);
    if (to !== from) await this.commit([], undefined, [{ ...list, items }]);
    return { from, to };
  }

  /**
   * IP-8: put an item under another in a hierarchical list, or at the top
   * with null. An item cannot sit under itself or anything under it.
   */
  async setListItemParent(
    listId: string,
    itemId: string,
    parentId: string | null,
  ): Promise<{ from: string | null; to: string | null }> {
    const list = this.editableList(listId);
    const problem = parentProblem(list.items, itemId, parentId);
    if (problem) throw new RepositoryError(problem);
    const from = list.items.find((i) => i.id === itemId)?.parentId ?? null;
    if (from !== parentId) {
      const items = list.items.map((i) => (i.id === itemId ? { ...i, parentId } : i));
      await this.commit([], undefined, [{ ...list, items }]);
    }
    return { from, to: parentId };
  }

  /**
   * IP-9, IP-10: change an item's colour (null clears it) or its extra
   * values (merged; a value of null removes that key).
   */
  async setListItemLook(
    listId: string,
    itemId: string,
    change: { color?: string | null; extra?: Record<string, string | number | null> },
  ): Promise<StoredListItem> {
    const list = this.editableList(listId);
    const item = list.items.find((i) => i.id === itemId);
    if (!item) throw new RepositoryError(`The ${list.label} list has no item ${itemId}.`);
    const drop = new Set(
      Object.entries(change.extra ?? {})
        .filter(([, v]) => v === null)
        .map(([k]) => k),
    );
    const extra = Object.fromEntries(
      Object.entries({ ...item.extra, ...change.extra }).filter(
        (e): e is [string, string | number] => !drop.has(e[0]) && e[1] !== null,
      ),
    );
    const next: StoredListItem = {
      ...item,
      ...this.itemLook(listId, {
        color: change.color === undefined ? (item.color ?? null) : change.color,
        extra,
      }),
    };
    const items = list.items.map((i) => (i.id === itemId ? next : i));
    await this.commit([], undefined, [{ ...list, items }]);
    return next;
  }

  /** IP-10, IP-11, IP-14: the bible's settings, every missing value filled with its default. */
  bibleSettings(): BibleSettings {
    return bibleSettings(this.model.get('meta', BIBLE_SETTINGS_ID));
  }

  /**
   * Change any part of the bible's settings. A settings write: the meta
   * document only; writes run one after another so two
   * quick changes both land. A value that does not fit is refused in plain words.
   */
  setBibleSettings(patch: BibleSettingsPatch): Promise<BibleSettings> {
    const run = this.briefQueue.then(() => this.writeBibleSettings(patch));
    this.briefQueue = run.catch(() => undefined);
    return run;
  }

  private async writeBibleSettings(patch: BibleSettingsPatch): Promise<BibleSettings> {
    const p = BibleSettingsPatch.parse(patch);
    const cur = this.bibleSettings();
    const next = {
      cultureUnit: p.cultureUnit ?? cur.cultureUnit,
      imprint: p.imprint ?? cur.imprint,
      plainNames: p.plainNames ?? cur.plainNames,
      numbers: { ...cur.numbers, ...p.numbers },
      templates: {
        ...cur.templates,
        ...p.templates,
        linkTypeLabels: p.templates?.linkTypeLabels
          ? { ...cur.templates.linkTypeLabels, ...p.templates.linkTypeLabels }
          : cur.templates.linkTypeLabels,
      },
    };
    const checked = BibleSettingsSchema.safeParse(next);
    if (!checked.success) {
      throw new RepositoryError(checked.error.issues[0]?.message ?? 'That setting is not valid.');
    }
    await this.writeMeta({ _id: BIBLE_SETTINGS_ID, ...checked.data });
    this.emitter.emit('settings');
    return this.bibleSettings();
  }

  /** The bible's settings changed (A47). */
  onSettingsChange(listener: () => void): () => void {
    this.emitter.on('settings', listener);
    return () => this.emitter.off('settings', listener);
  }

  /** SB-2, SB-6, IP-11: what a brief selection reads: the window both ways and the budget. */
  selectionSettings(): SelectionSettings {
    const { numbers } = this.bibleSettings();
    return { ...this.briefSettings(), ahead: numbers.windowAfter };
  }

  /** IP-12: the default eras a new bible copies (name, start, end), in their stored order. */
  eraDefaults(): { name: string; startYear: number; endYear: number }[] {
    const list = this.model.get('lists', 'eraDefaults') as ListDoc | undefined;
    return (list?.items ?? [])
      .map(eraRangeFromItem)
      .filter((r): r is NonNullable<typeof r> => r !== null)
      .map((r) => ({ name: r.name, startYear: r.startYear, endYear: r.endYear }));
  }

  /** IP-12: replace the default eras. Each needs a name and an end at or after its start. */
  async setEraDefaults(
    rows: readonly { name: string; startYear: number; endYear: number }[],
  ): Promise<{ name: string; startYear: number; endYear: number }[]> {
    const items: ListItemInput[] = [];
    for (const r of rows) {
      const name = r.name.trim();
      if (!name) throw new RepositoryError('A default era needs a name.');
      if (!Number.isInteger(r.startYear) || !Number.isInteger(r.endYear)) {
        throw new RepositoryError(`${name} starts and ends in whole years.`);
      }
      if (r.endYear < r.startYear) {
        throw new RepositoryError(
          `${name} ends in ${r.endYear}, before it starts in ${r.startYear}.`,
        );
      }
      const id = `${r.startYear}-${r.endYear}`;
      if (items.some((i) => i.id === id)) {
        throw new RepositoryError(`Two default eras run from ${r.startYear} to ${r.endYear}.`);
      }
      items.push({ id, label: name, parentId: null });
    }
    const list = ListDoc.parse({ _id: 'eraDefaults', label: 'Default eras', items });
    await this.commit([], undefined, [list]);
    return this.eraDefaults();
  }

  // ---------- a47-house ----------

  /**
   * IP-17: rename the item a list item proposal adds, before approval
   * (`data.label`). The same rules as when it was proposed: not blank, and
   * not a name the list already has.
   */
  private async editListAddLabel(
    proposal: Proposal,
    data: Record<string, unknown>,
  ): Promise<Proposal> {
    const add = proposal.listAdd as ListAddProposal;
    const label = typeof data.label === 'string' ? data.label.trim() : '';
    if (!label) throw new RepositoryError('A list item needs a name.');
    if (label.length > 200)
      throw new RepositoryError('A list item name is at most 200 characters.');
    if (label === add.label) return proposal;
    const list = this.storedList(add.listId);
    const same = list.items.find((i) => i.label.toLowerCase() === label.toLowerCase());
    if (same) {
      throw new RepositoryError(
        `The ${list.label} list already has ${same.label}. Reject this proposal and use it instead.`,
      );
    }
    return this.saveProposal({ ...proposal, listAdd: { ...add, label }, edited: true });
  }
}

const STORY_TIME_ID = 'storyTime';

/**
 * A58 (PH-8): the event a `meta` document changed elsewhere sends, the same
 * one its own setter sends here. `rev` sends none; any other meta document
 * (brief settings, the scene outline, snapshot settings, Claude instructions,
 * the tray marks, the bridge) sends `settings`, which the views that show
 * one read again on.
 */
const META_SIGNALS: Record<string, string> = {
  storyTime: 'storyTime',
  treeLayout: 'tree',
  bibleSettings: 'settings',
  [ROMANIZATION_META_ID]: 'lists',
  communityNotes: 'lists',
};

/** One saved version of the scene outline (PL-5); `breaks` since A37, `years` since A39 (an older `ranges` is ignored). */
interface SceneVersionDoc {
  _id: string;
  at: string;
  until: string;
  text: string;
  breaks?: SceneBreaks;
  years?: SceneYears;
}

/** The scene outline as the repository returns it. */
interface SceneOutlineDoc {
  text: string;
  breaks: SceneBreaks;
  years: SceneYears;
  modifiedAt: string | null;
}
const BRIEF_SETTINGS_ID = 'briefSettings';
/** a47-model: the bible's settings (IP-10, IP-11, IP-14). */
export const BIBLE_SETTINGS_ID = 'bibleSettings';
const COMMUNITY_NOTES_ID = 'communityNotes';
const SNAPSHOT_SETTINGS_ID = 'snapshotSettings';
const TREE_LAYOUT_ID = 'treeLayout';
/** A55: the bridge's own note in `meta`: when the bible was first given to the phone. */
export { BRIDGE_META_ID };
/** A56: the From the notebook tray's marks. */
export const TRAY_META_ID = 'notebookTray';

// ---------- a47-guard ----------

/** Options for a write; `importer` is set only by the manuscript importer, never from IPC (IP-18). */
export interface WriteOptions {
  importer?: boolean;
  /**
   * A56 (FN-7): the `modifiedAt` the writer planned against. If the stored
   * entry has moved since, `update` throws `EntryMoved` and writes nothing.
   */
  expectModifiedAt?: string;
}

/** A56 (FN-7), A58 (PH-11): the entry changed after the write was planned, so the write was skipped. */
export class EntryMoved extends RepositoryError {
  constructor() {
    super(ENTRY_MOVED_MESSAGE);
    this.name = 'EntryMoved';
  }
}

/** What `propose` takes for a `listAdd` proposal (IP-17). */
export interface ListAddInput {
  listId: string;
  label: string;
  parentId?: string | null;
  ref: string;
}

/** What a purge removed (IP-16). */
export interface PurgeCounts {
  entries: number;
}

const CLAUDE_INSTRUCTIONS_ID = 'claudeInstructions';
const CLAUDE_INSTRUCTIONS_MAX = 20_000;

/** IP-18: the plain error for a write to the manuscript fields from anything but the importer. */
export const MANUSCRIPT_LOCKED = 'The manuscript text is imported, not edited here. Use Re-import.';

/** IP-16: Delete forever is only for an entry already in the trash. */
export const PURGE_NOT_IN_TRASH =
  'Only an entry in the trash can be deleted forever. Move it to the trash first.';

/** IP-18: fields only the manuscript importer writes. */
export const LOCKED_FIELDS: Partial<Record<EntryCollection, readonly string[]>> = {
  chapters: ['manuscriptText', 'manuscriptSource', 'sourceFile'],
};

/** The locked fields a patch would change. Absent and empty count as the same. */
export function lockedTouched(
  c: EntryCollection,
  prior: Record<string, unknown>,
  patch: Record<string, unknown>,
): string[] {
  const blank = (v: unknown) => (v === undefined || v === null || v === '' ? null : v);
  return (LOCKED_FIELDS[c] ?? []).filter((k) => k in patch && blank(patch[k]) !== blank(prior[k]));
}

const LIST_ITEM_LABELS: Record<string, string> = {
  communities: 'Community',
  eventCategories: 'Event category',
  regions: 'Region',
  languages: 'Language',
};

/** A list's item in the singular, as the diff names it. */
export const listItemLabel = (listId: string): string => LIST_ITEM_LABELS[listId] ?? listId;

function collectRefs(value: unknown, out: Set<string>): void {
  if (typeof value === 'string') {
    if (ListRef.safeParse(value).success) out.add(value);
  } else if (Array.isArray(value)) {
    for (const v of value) collectRefs(v, out);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) collectRefs(v, out);
  }
}

function replaceRefs(value: unknown, values: Map<string, string>): unknown {
  if (typeof value === 'string') return values.get(value) ?? value;
  if (Array.isArray(value)) return value.map((v) => replaceRefs(v, values));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, replaceRefs(v, values)]));
  }
  return value;
}
