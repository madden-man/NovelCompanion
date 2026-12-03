import { deleteCommand, editCommand, restoreCommand } from '../../../shared/domain/undoRunner';
import { WriteFieldset, useConnection, useWriteGuard } from '../connection';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  collectionInfo,
  editableFields,
  entrySchemas,
  withoutDerived,
  entryTitle,
  manifests,
} from '../../../shared/schema';
import type { EntryCollection } from '../../../shared/schema';
import { patchBetween } from '../../../shared/domain/diff';
import { fieldIssues, labelPath } from '../../../shared/domain/issues';
import type { FieldIssue } from '../../../shared/domain/issues';
import type { FieldWarning } from '../../../shared/domain/warnings';
import { call, callIn, plainError } from '../api';
import { notSavedText } from '../../../shared/errors';
import type { Entry } from './data';
import { Field } from './fields';
import { EntryEditable, onEntryChain, renameSpec } from './editable';
import { formatTime } from './format';
import { useUndo } from './undo';
import { CharacterPage } from './character';
import { NotebookList, NotebookPageView, VoiceList, hasNotebook } from './notebook';
import { ChapterAlignment } from './sessions/alignment';
import { ChapterStrands } from './outline/ChapterPage';
import { Zh, useWorkspaceOpen } from './Zh';
import { useBibleSettings } from './bibleSettings';
import { autosaveMaxMs } from '../../../shared/schema/settings';
import { useCapabilities } from '../capabilities';

export type SaveStatus = 'loading' | 'saved' | 'pending' | 'saving' | 'error' | 'missing';

/**
 * Debounce for autosave, and the longest a change may wait while typing goes
 * on (ED-2), by default. A47 (IP-11): the bible's `numbers.autosaveMs` and
 * `autosaveMaxMs` replace them; both stay under a second (BK-4).
 */
export const AUTOSAVE_DEBOUNCE_MS = 500;
export const AUTOSAVE_MAX_WAIT_MS = 700;
/**
 * A save that failed is tried again after this, then twice this, then three
 * times (ED-2), never while a snapshot is open read-only (ARCH-6), and never
 * once the editor or its workspace has gone. When MongoDB is back (or
 * read-only ends) the typing still not stored is sent again at once.
 */
const AUTOSAVE_RETRY_MS = 1000;
const AUTOSAVE_RETRIES = 3;

/**
 * Autosave for one entry (ED-2): every change updates the draft at once and
 * is written 500 ms after the last keystroke, and never more than 700 ms after
 * the first unsaved one. Each save becomes one undo command (ED-3).
 */
export function useAutosave(collection: EntryCollection, id: string) {
  const { numbers } = useBibleSettings();
  const undo = useUndo();
  const [draft, setDraft] = useState<Entry | null>(null);
  const [warnings, setWarnings] = useState<FieldWarning[]>([]);
  const [issues, setIssues] = useState<FieldIssue[]>([]);
  const [status, setStatus] = useState<SaveStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const saved = useRef<Entry | null>(null);
  const current = useRef<Entry | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firstPending = useRef<number | null>(null);
  const inflight = useRef<Promise<void> | null>(null);
  const retries = useRef(0);
  /** The plain reason the last save failed, for what a bible switch says was not saved. */
  const lastError = useRef<string | null>(null);
  /** False once the editor has closed: no timer or retry of it runs after that. */
  const mounted = useRef(true);
  const connection = useConnection().status?.state;
  const readOnly = useRef(false);
  readOnly.current = connection === 'readOnly';
  /** Typing that is not stored yet, a failed save included. */
  const unsaved = () => current.current !== null && current.current !== saved.current;

  const [reloads, setReloads] = useState(0);
  const reload = useCallback(() => setReloads((n) => n + 1), []);

  /**
   * IP-1: a write made elsewhere on this entry (an Editable in the page) becomes the
   * saved base, while fields with unsaved typing keep it, so the next save is only them.
   */
  const adopt = useCallback((entry: Entry) => {
    const base = saved.current;
    const cur = current.current;
    const dirty = base && cur ? Object.keys(patchBetween(base, cur).forward) : [];
    const next =
      dirty.length && cur
        ? ({ ...entry, ...Object.fromEntries(dirty.map((k) => [k, cur[k]])) } as Entry)
        : entry;
    saved.current = entry;
    current.current = next;
    setDraft(next);
  }, []);

  useEffect(() => {
    let live = true;
    call('entry.get', { collection, id })
      .then((r) => {
        if (!live) return;
        // Typing landed while this read was out: keep it (IP-1).
        if (saved.current && current.current !== saved.current) return adopt(r.entry as Entry);
        saved.current = r.entry as Entry;
        current.current = r.entry as Entry;
        setDraft(r.entry as Entry);
        setWarnings(r.warnings);
        setIssues([]);
        setError(null);
        setStatus('saved');
      })
      .catch((e: unknown) => {
        if (!live) return;
        // A58 L1: the phone with no connection and nothing stored says so; the entry is not gone.
        setError((e as { code?: unknown }).code === 'unreachable' ? plainError(e) : null);
        setStatus('missing');
      });
    return () => {
      live = false;
    };
  }, [collection, id, reloads, adopt]);

  const save = useCallback(async (): Promise<void> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (inflight.current) await inflight.current;
    // Loop so changes typed while a save was in flight go out next.
    for (;;) {
      // A57: once the workspace has gone (another bible opened), nothing more is sent, and
      // nothing while a snapshot is open read-only (ARCH-6); MongoDB coming back sends it.
      if (!undo.live() || readOnly.current) return;
      const base = saved.current;
      const target = current.current;
      if (!base || !target) return;
      const { forward } = patchBetween(base, target);
      if (Object.keys(forward).length === 0) {
        firstPending.current = null;
        setStatus('saved');
        return;
      }
      const check = entrySchemas[collection].safeParse(withoutDerived(collection, target));
      if (!check.success) {
        setIssues(fieldIssues(check.error.issues));
        setStatus('error');
        setError(null);
        lastError.current = null;
        return;
      }
      setIssues([]);
      setStatus('saving');
      // Queued behind any in-place save of this entry (a heading rename), never beside it.
      // Sent as a write of this workspace's bible, so main refuses it once another is open.
      const run = onEntryChain(collection, id, () =>
        callIn(undo.bible, 'entry.update', { collection, id, patch: forward }),
      ).then(
        (r) => {
          const entry = r.entry as Entry;
          retries.current = 0;
          saved.current = entry;
          setWarnings(r.warnings);
          setError(null);
          lastError.current = null;
          const labels = Object.keys(forward).map((k) => labelPath(manifests[collection], k));
          // Built from the stored documents, so each step expects what is really stored.
          undo.record(
            editCommand(
              `Changed ${labels.join(', ')} on ${entryTitle(entry)}`,
              collection,
              id,
              base,
              entry,
            ),
          );
          undo.markSaved(entry);
          if (current.current === target) {
            current.current = entry;
            setDraft(entry);
            firstPending.current = null;
            setStatus('saved');
          } else {
            setStatus('pending');
          }
          return true;
        },
        (e: unknown) => {
          lastError.current = plainError(e);
          setError(lastError.current);
          setStatus('error');
          // The typing is kept and sent again; a flush, closing the editor, or MongoDB
          // coming back sends it too. A read-only snapshot refuses it, so no retry then.
          if (
            retries.current < AUTOSAVE_RETRIES &&
            !timer.current &&
            mounted.current &&
            undo.live() &&
            !readOnly.current
          ) {
            retries.current += 1;
            timer.current = setTimeout(() => void save(), AUTOSAVE_RETRY_MS * retries.current);
          }
          return false;
        },
      );
      inflight.current = run.then(() => undefined);
      const ok = await run;
      inflight.current = null;
      if (!ok || current.current === saved.current) return;
    }
  }, [collection, id, undo]);

  const setField = useCallback(
    (name: string, value: unknown) => {
      if (!current.current) return;
      const next = { ...current.current, [name]: value } as Entry;
      current.current = next;
      setDraft(next);
      setStatus('pending');
      const now = Date.now();
      firstPending.current ??= now;
      const waited = now - firstPending.current;
      // IP-11: the bible's autosave delay, and the longest wait it allows.
      const delay = Math.max(0, Math.min(numbers.autosaveMs, autosaveMaxMs(numbers) - waited));
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void save(), delay);
    },
    [save, numbers],
  );

  /** Saves what is pending; resolves to what is still not stored, for a bible switch to show. */
  const flushAndSay = useCallback(async (): Promise<string | undefined> => {
    if (timer.current || inflight.current || unsaved()) await save();
    const base = saved.current;
    const left = current.current;
    if (!base || !left || !unsaved()) return undefined;
    const fields = Object.keys(patchBetween(base, left).forward);
    if (fields.length === 0) return undefined;
    const labels = fields.map((k) => labelPath(manifests[collection], k)).join(', ');
    return `Not saved: ${labels} on ${entryTitle(left)}. ${lastError.current ?? 'Fix the marked fields.'}`;
  }, [save, collection]);

  const flush = useCallback(async () => {
    await flushAndSay();
  }, [flushAndSay]);

  useEffect(() => undo.registerFlush(flushAndSay), [undo, flushAndSay]);

  // Save what is pending when the editor closes, once, while its workspace is still the open
  // bible's (A57: never after another bible opened); no timer or retry runs after this.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const pending = timer.current !== null;
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      if ((pending || unsaved()) && undo.live()) void save();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save]);

  // ED-2, ARCH-6: MongoDB answered again or read-only ended: typing still not stored goes now,
  // with its retries back, without waiting for another keystroke.
  const lastState = useRef(connection);
  useEffect(() => {
    const was = lastState.current;
    lastState.current = connection;
    if (connection !== 'connected' || was === undefined || was === 'connected') return;
    retries.current = 0;
    if (!timer.current && unsaved() && mounted.current) void save();
  }, [connection, save]);

  // Another writer (undo, a restore, a rename) changed something: reload when nothing is pending.
  useEffect(
    () =>
      window.api.on('bible.changed', () => {
        if (!timer.current && !inflight.current && current.current === saved.current) reload();
      }),
    [reload],
  );

  return { draft, warnings, issues, status, error, setField, flush, reload, adopt };
}

export function SaveState({ status, error }: { status: SaveStatus; error: string | null }) {
  const text =
    status === 'saved'
      ? 'Saved'
      : status === 'saving'
        ? 'Saving'
        : status === 'pending'
          ? 'Saving soon'
          : status === 'loading'
            ? 'Loading'
            : status === 'missing'
              ? 'Not found'
              : notSavedText(error);
  return (
    <span className={`autosave ${status}`} data-testid="autosave" role="status" aria-live="polite">
      {text}
    </span>
  );
}

/**
 * Move to trash and restore (ED-5): one confirm before deleting.
 * Used at the foot of an entry page, in an embedded editor, and by the tree inspector (FT-2).
 */
export function TrashControls(props: {
  collection: EntryCollection;
  id: string;
  title: string;
  inTrash: boolean;
  /** Save pending edits first, so the trash holds the latest version. */
  beforeDelete: () => Promise<void>;
  onChanged: () => void;
  extra?: ReactNode;
  /** The trash button's text, when "Move to trash" does not say enough where it sits. */
  label?: string;
}) {
  const { collection, id, title } = props;
  const undo = useUndo();
  const ro = useWriteGuard();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const trashButton = useRef<HTMLButtonElement | null>(null);
  const keepButton = useRef<HTMLButtonElement | null>(null);

  // NF-2: the confirm takes focus on its safe choice, and Escape or Keep it hands focus back.
  // Before paint, so a key pressed as soon as the confirm shows lands in it.
  useLayoutEffect(() => {
    if (confirmDelete) keepButton.current?.focus();
  }, [confirmDelete]);
  const keep = () => {
    setConfirmDelete(false);
    trashButton.current?.focus();
  };

  const askDelete = async () => {
    setActionError(null);
    try {
      await props.beforeDelete();
      setConfirmDelete(true);
    } catch (e) {
      setActionError(plainError(e));
    }
  };

  const doDelete = async () => {
    try {
      await call('entry.delete', { collection, id });
      undo.record(deleteCommand(collection, id, title));
      // A57: the status bar says it, with Undo.
      undo.toast(`Moved ${title} to the trash.`);
      setConfirmDelete(false);
      props.onChanged();
    } catch (e) {
      setActionError(plainError(e));
    }
  };

  const doRestore = async () => {
    try {
      await call('entry.restore', { collection, id });
      undo.record(restoreCommand(collection, id, title));
      props.onChanged();
    } catch (e) {
      setActionError(plainError(e));
    }
  };

  return (
    <>
      <div className="row">
        {props.extra}
        {props.inTrash ? (
          <button
            type="button"
            className="btn"
            onClick={() => void doRestore()}
            disabled={ro.off}
            {...ro.tip}
          >
            Restore from trash
          </button>
        ) : (
          <button
            ref={trashButton}
            type="button"
            className="btn danger"
            onClick={() => void askDelete()}
            disabled={ro.off}
            {...ro.tip}
          >
            {props.label ?? 'Move to trash'}
          </button>
        )}
      </div>
      {actionError && (
        <p className="callout crit" role="alert">
          {actionError}
        </p>
      )}
      {confirmDelete && (
        <div
          className="panel stack confirm"
          role="dialog"
          aria-label="Move to trash"
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            keep();
          }}
        >
          <strong>Move {title} to the trash?</strong>
          <div className="row">
            <button type="button" className="btn danger" onClick={() => void doDelete()}>
              Move to trash
            </button>
            <button ref={keepButton} type="button" className="btn" onClick={keep}>
              Keep it
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** One entry's page beside its section list, with its dates and trash at the foot (A43). */
export function EntryPane(props: {
  collection: EntryCollection;
  id: string;
  onOpen: (collection: EntryCollection, id: string) => void;
  onClosed: () => void;
  /** MS-2: a chapter was ticked Written here; open its summary. */
  onWritten?: (chapterId: string) => void;
  /** SM-1: the relatives line opens the family tree on this person. */
  onOpenTree?: (characterId: string) => void;
  /** A58 U2: what the phone adds under a chapter's fields. */
  footer?: ReactNode;
}) {
  const { collection, id } = props;
  const ed = useAutosave(collection, id);
  // A58 (PH-5): the desk's import and alignment parts show only where their channels work.
  const can = useCapabilities();
  // A55 (NB-8): a page from the phone open across the screen, and the row to focus when it closes.
  const [notebookPage, setNotebookPage] = useState<string | null>(null);
  const [notebookReturn, setNotebookReturn] = useState<string | null>(null);
  const [offerWritten, setOfferWritten] = useState(false);
  const writtenNow = ed.draft?.written === true;
  const [seenWritten, setSeenWritten] = useState<boolean | null>(null);
  if (ed.draft && collection === 'chapters' && seenWritten !== writtenNow) {
    // Adjusted during render: offer the flow only on a false to true change.
    setSeenWritten(writtenNow);
    setOfferWritten(seenWritten === false && writtenNow);
  }
  const info = collectionInfo[collection];
  const manifest = manifests[collection];
  const draft = ed.draft;

  if (ed.status === 'missing') {
    return (
      <div className="ws-editor">
        <p className="callout warn">{ed.error ?? 'This entry no longer exists.'}</p>
        <button type="button" className="btn" onClick={props.onClosed}>
          Back to the list
        </button>
      </div>
    );
  }
  if (!draft) {
    return (
      <div className="ws-editor">
        <p aria-live="polite">Loading the entry.</p>
      </div>
    );
  }
  const inTrash = Boolean(draft.deletedAt);
  // A family's or an era's heading shows its title, so it edits the title; its Name field
  // below edits the name. Every other heading edits what a list row's rename does.
  const heading =
    collection === 'families' || collection === 'eraStates'
      ? { path: 'title', label: 'Title', extraPatch: undefined }
      : renameSpec(collection);
  const messages = { warnings: ed.warnings, issues: ed.issues };
  const fields = editableFields(manifest).filter(
    (spec) => spec.name !== 'summaryOutOfDate' || can('manuscript.read'),
  );
  const warningCount = ed.warnings.length > 0 && (
    <span className="chip warn-chip" data-testid="warning-count">
      {ed.warnings.length === 1
        ? '1 field has a warning.'
        : `${ed.warnings.length} fields have warnings.`}
    </span>
  );

  if (notebookPage) {
    return (
      <div className="ws-editor" data-testid="editor" data-entry-id={id}>
        <NotebookPageView
          id={notebookPage}
          onOpen={props.onOpen}
          onClose={() => {
            setNotebookReturn(notebookPage);
            setNotebookPage(null);
          }}
        />
      </div>
    );
  }

  // SM-1, A43: every section is the list and the page, and the page takes the whole width.
  // Dates and trash sit at its foot; undo is in the top bar.
  return (
    <>
      <section
        className="ws-editor"
        // SM-1: a character page's own heading is the only name on it. The region keeps the
        // plain title as its name, since the heading below holds an editable name.
        aria-label={entryTitle(draft)}
        data-testid="editor"
        data-entry-id={id}
      >
        <header className="editor-head">
          {collection !== 'characters' && (
            <div className="stack tight">
              <span className="eyebrow">{info.singular}</span>
              <h2 id="editor-title" className="title">
                {/* A57, IP-13: the name is edited where it is shown, through the same rename
                    as a list row: click or F2 opens it, Enter or blur saves, Escape cancels. */}
                <EntryEditable
                  collection={collection}
                  id={id}
                  entry={draft}
                  kind="text"
                  allowEmpty={false}
                  path={heading.path}
                  label={heading.label}
                  extraPatch={heading.extraPatch}
                  placeholder={entryTitle(draft)}
                  display={() => <Zh text={entryTitle(draft)} />}
                  onSaved={ed.adopt}
                  testId="editor-heading"
                  // Not the form field's path: the Title field below already answers to it.
                  data-field="heading"
                />
              </h2>
            </div>
          )}
          <span className="row tight editor-state">
            {warningCount}
            <SaveState status={ed.status} error={ed.error} />
          </span>
        </header>
        {inTrash && (
          <p className="callout warn" role="status">
            This entry is in the trash.
          </p>
        )}
        {offerWritten && props.onWritten && (
          <p className="callout" role="status" data-testid="written-offer">
            This chapter is marked as written.{' '}
            <button
              type="button"
              className="link-btn"
              onClick={() => void ed.flush().then(() => props.onWritten?.(id))}
            >
              Review its summary
            </button>
          </p>
        )}
        {collection === 'characters' ? (
          <CharacterPage
            id={id}
            draft={draft}
            messages={messages}
            onChange={ed.setField}
            onSaved={ed.adopt}
            onOpen={props.onOpen}
            onOpenTree={props.onOpenTree}
          />
        ) : (
          <>
            <form className="editor-fields rich-verse" onSubmit={(e) => e.preventDefault()}>
              <WriteFieldset>
                {fields.map((spec) =>
                  collection === 'chapters' && spec.name === 'strands' ? (
                    // KB-3, A40: the strands with ages and places.
                    <ChapterStrands
                      key={spec.name}
                      id={id}
                      draft={draft}
                      messages={messages}
                      onChange={(next) => ed.setField('strands', next)}
                    />
                  ) : (
                    <Field
                      key={spec.name}
                      spec={spec}
                      value={draft[spec.name]}
                      path={spec.name}
                      messages={messages}
                      root={draft}
                      onChange={(v) => ed.setField(spec.name, v)}
                    />
                  ),
                )}
              </WriteFieldset>
            </form>
          </>
        )}
        {props.footer}
        {collection === 'chapters' && !inTrash && can('continuity.findings') && (
          <ChapterAlignment key={id} chapterId={id} onOpen={props.onOpen} />
        )}
        {collection === 'characters' && (
          <VoiceList
            characterId={id}
            onOpenPage={(pageId) => {
              void ed.flush().then(() => setNotebookPage(pageId));
            }}
          />
        )}
        {hasNotebook(collection) && (
          <NotebookList
            collection={collection}
            id={id}
            returnTo={notebookReturn}
            onOpenPage={(pageId) => {
              void ed.flush().then(() => setNotebookPage(pageId));
            }}
          />
        )}
        <aside className="entry-tools" aria-label="Dates and trash" data-testid="entry-tools">
          <dl className="kv">
            <dt>Created</dt>
            <dd>{formatTime(draft.createdAt)}</dd>
            <dt>Last changed</dt>
            <dd>{formatTime(draft.modifiedAt)}</dd>
          </dl>
          <div className="stack tight">
            <TrashControls
              collection={collection}
              id={id}
              title={entryTitle(draft)}
              inTrash={inTrash}
              beforeDelete={ed.flush}
              onChanged={ed.reload}
            />
          </div>
        </aside>
      </section>
    </>
  );
}

/**
 * The generic editor for one entry inside another screen, such as the tree's
 * inspector (FT-7) or a row opened in place (A43): the same fields, autosave, warnings, undo, and trash flow
 * as the main editor, so an edit here is the same data everywhere (FT-3).
 */
export function EmbeddedEditor(props: {
  collection: EntryCollection;
  id: string;
  onChanged?: () => void;
  /** False when the host shows its own trash control for this entry (the tree inspector). */
  trash?: boolean;
  /** A43: the editor opened in place on its screen; Close shows in its heading. */
  onClose?: () => void;
}) {
  const { collection, id } = props;
  const ed = useAutosave(collection, id);
  // A55 (NB-7, NB-8): the Notebook list here too (a place on the Places tab), its page in place of the editor.
  const [notebookPage, setNotebookPage] = useState<string | null>(null);
  const [notebookReturn, setNotebookReturn] = useState<string | null>(null);
  const workspaceOpen = useWorkspaceOpen();
  const manifest = manifests[collection];
  const draft = ed.draft;
  const close = props.onClose && (
    <button type="button" className="btn small" onClick={props.onClose}>
      Close
    </button>
  );
  if (ed.status === 'missing') {
    return (
      <div className="row">
        <p className="callout warn">{ed.error ?? 'This entry no longer exists.'}</p>
        {close}
      </div>
    );
  }
  if (!draft) return <p aria-live="polite">Loading the entry.</p>;
  if (notebookPage) {
    return (
      <NotebookPageView
        id={notebookPage}
        onOpen={(c, target) => workspaceOpen?.(c, target)}
        onClose={() => {
          setNotebookReturn(notebookPage);
          setNotebookPage(null);
        }}
      />
    );
  }
  const inTrash = Boolean(draft.deletedAt);
  const messages = { warnings: ed.warnings, issues: ed.issues };
  return (
    <section
      className="stack embedded-editor"
      aria-label={`Edit ${entryTitle(draft)}`}
      data-testid="editor"
      data-entry-id={id}
    >
      <header className="editor-head">
        <div className="stack tight">
          <span className="eyebrow">{collectionInfo[collection].singular}</span>
          <h3>
            <Zh text={entryTitle(draft)} />
          </h3>
        </div>
        <span className="row tight editor-state">
          <SaveState status={ed.status} error={ed.error} />
          {close}
        </span>
      </header>
      {inTrash && (
        <p className="callout warn" role="status">
          This entry is in the trash.
        </p>
      )}
      {ed.warnings.length > 0 && (
        <p className="callout warn" data-testid="warning-count">
          {ed.warnings.length === 1
            ? '1 field has a warning.'
            : `${ed.warnings.length} fields have warnings.`}
        </p>
      )}
      {props.trash !== false && (
        <TrashControls
          collection={collection}
          id={id}
          title={entryTitle(draft)}
          inTrash={inTrash}
          beforeDelete={ed.flush}
          onChanged={() => {
            ed.reload();
            props.onChanged?.();
          }}
        />
      )}
      <form className="editor-fields rich-verse" onSubmit={(e) => e.preventDefault()}>
        <WriteFieldset>
          {editableFields(manifest).map((spec) => (
            <Field
              key={spec.name}
              spec={spec}
              value={draft[spec.name]}
              path={spec.name}
              messages={messages}
              root={draft}
              onChange={(v) => ed.setField(spec.name, v)}
            />
          ))}
        </WriteFieldset>
      </form>
      {collection === 'places' && (
        <NotebookList
          collection={collection}
          id={id}
          returnTo={notebookReturn}
          onOpenPage={(pageId) => {
            void ed.flush().then(() => setNotebookPage(pageId));
          }}
        />
      )}
    </section>
  );
}
