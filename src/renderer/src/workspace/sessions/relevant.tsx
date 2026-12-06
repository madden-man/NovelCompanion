import { NotebookPageView } from '../notebook';
import { WriteFieldset } from '../../connection';
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Request, Response } from '../../../../shared/ipc';
import { characterName } from '../../../../shared/domain/timeline';
import { call, plainError } from '../../api';
import { briefSettingsCommand } from '../../../../shared/undoCommands';
import { useUndo } from '../undo';
import { useEntries, useStore } from '../data';
import { useStoryTime } from '../storyTime';
import { useStrandOptions } from '../timeline/StoryTimeDialog';
import { PovExtras } from './povPickers';
import { RelevantBody } from './relevantBody';
import { useOverrides } from './overrides';
import { deskStrand } from './common';
import type { OpenEntry, SelectionView } from './common';
import { Lectern, closeLectern, openLectern, useBookmark, useLecternOpen } from './lectern';
import { usePhone } from '../../phone';
import { useImprint } from '../../appearance';
import { railName } from '../../../../shared/imprints';
import { lastSittingLine } from '../../../../shared/domain/sitting';
import type { Sitting } from '../../../../shared/sittings';
import { useCapabilities } from '../../capabilities';
import './phone.css';
import { keys } from '../../../../shared/shortcuts';
import { DeskAlbum } from '../music/MusicButton';

export type BriefInput = Request<'session.relevant'>['input'];

/**
 * The section a session is about, from the story time: the chapter picked in
 * Writing, else the story year and a point of view picked here (SB-1, TM-3).
 */
export function useSessionInput(
  pov: string | null,
  extras: { placeIds?: string[]; characterIds?: string[] } = {},
): BriefInput | null {
  const story = useStoryTime();
  const time = story.time ?? { year: story.year };
  const places = extras.placeIds;
  const chars = useMemo(
    () => extras.characterIds?.filter((c) => c !== pov),
    [extras.characterIds, pov],
  );
  return useMemo(() => {
    // A picked strand is that strand, not the whole chapter (SB-1).
    if (time.chapterId && time.strandId) {
      return { kind: 'strand', chapterId: time.chapterId, strandId: time.strandId };
    }
    if (time.chapterId) return { kind: 'chapter', chapterId: time.chapterId };
    if (pov) {
      return {
        kind: 'pov',
        year: time.year,
        povCharacterId: pov,
        ...(places?.length ? { placeIds: places } : {}),
        ...(chars?.length ? { characterIds: chars } : {}),
      };
    }
    return null;
  }, [time.chapterId, time.strandId, time.year, pov, places, chars]);
}

/** The SB-2 selection for an input, kept live as the bible and the settings change. */
export function useSelection(
  input: BriefInput | null,
  overrides: { add?: string[]; remove?: string[] } = {},
  bump = 0,
) {
  const { version } = useStore();
  const [result, setResult] = useState<Response<'session.relevant'> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = JSON.stringify([input, overrides.add ?? [], overrides.remove ?? []]);
  useEffect(() => {
    if (!input) return;
    let live = true;
    call('session.relevant', {
      input,
      add: overrides.add ?? [],
      remove: overrides.remove ?? [],
    })
      .then((r) => {
        if (!live) return;
        setResult(r);
        setError(null);
      })
      .catch((e: unknown) => {
        if (live) setError(plainError(e));
      });
    return () => {
      live = false;
    };
    // The key holds the input and overrides; version and bump reload on any change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, version, bump]);
  // With no input there is nothing to show, whatever was loaded before.
  return { result: input ? result : null, error };
}

/**
 * DS-10: the desk's own input while it is showing (a point of view picked on
 * it, its removals and keeps), so the lectern reads the same selection.
 */
type DeskPick = { input: BriefInput | null; overrides: { add?: string[]; remove?: string[] } };
let deskPick: DeskPick | null = null;
const deskListeners = new Set<() => void>();
function setDeskPick(next: DeskPick | null) {
  deskPick = next;
  deskListeners.forEach((fn) => fn());
}
const subscribeDesk = (fn: () => void) => {
  deskListeners.add(fn);
  return () => {
    deskListeners.delete(fn);
  };
};

/** DS-10: the lectern over the current session input, from the desk or from any screen. */
function OpenLectern() {
  const story = useStoryTime();
  const time = story.time ?? { year: story.year };
  const desk = useSyncExternalStore(subscribeDesk, () => deskPick);
  const own = useSessionInput(null);
  const input = desk ? desk.input : own;
  const { result, error } = useSelection(input, desk?.overrides);
  // While the selection loads the page is there, with its trap and Back, and no bookmark yet.
  const loading = !!input && !result && !error;
  return (
    <Lectern
      loading={loading}
      selection={input ? (result?.selection ?? null) : null}
      writing={time.chapterId ? { chapterId: time.chapterId, strandId: time.strandId } : null}
      year={time.year}
      error={error}
      onClose={closeLectern}
    />
  );
}

/**
 * DS-10: Cmd Shift L opens the lectern from any screen while a bible is open.
 * Mounted once in the workspace frame, beside the capture box; it draws the
 * lectern when open, and closes it (and forgets the desk's pick) when the
 * frame goes, as on a bible switch.
 */
export function LecternHost() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey) return;
      if (e.key.toLowerCase() !== 'l') return;
      // Another modal (the capture slip, a dialog) keeps the keyboard.
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      e.preventDefault();
      const at = document.activeElement;
      openLectern(at instanceof HTMLElement && at !== document.body ? at : null);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      closeLectern();
      setDeskPick(null);
    };
  }, []);
  return <LecternGate />;
}

function LecternGate() {
  return useLecternOpen() ? <OpenLectern /> : null;
}

/**
 * SB-2 step 3 window and SB-6 size budget, stored in the bible (ST-1). Shown
 * folded in Relevant to Session.
 */
export function BriefSettings({ onChanged }: { onChanged?: () => void }) {
  const undo = useUndo();
  const [s, setS] = useState<Response<'brief.settings.get'> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ids = { window: useId(), budget: useId() };
  const box = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    // A58 (PH-8, PH-10): read again after a change elsewhere, unless a field here holds typing;
    // leaving that field saves it, and the answer is the whole settings as stored.
    const load = () => {
      const typing = document.activeElement;
      if (!(typing instanceof HTMLInputElement && box.current?.contains(typing))) {
        void call('brief.settings.get', {}).then(setS);
      }
    };
    load();
    const offs = [window.api.on('settings.changed', load), window.api.on('bible.reloaded', load)];
    return () => offs.forEach((off) => off());
  }, []);
  if (!s) return null;
  const save = async (patch: { window?: number; budget?: number }) => {
    try {
      const before = s;
      const after = await call('brief.settings.set', patch);
      setS(after);
      if (before.window !== after.window || before.budget !== after.budget) {
        undo.record(briefSettingsCommand(call, before, after));
      }
      setError(null);
      onChanged?.();
    } catch (e) {
      setError(plainError(e));
    }
  };
  const fields = (
    <WriteFieldset className="stack tight">
      <div className="row">
        <div className="field">
          <label htmlFor={ids.window}>World events window (years before, plus one ahead)</label>
          <input
            id={ids.window}
            type="number"
            min={0}
            max={200}
            key={s.window}
            defaultValue={s.window}
            onBlur={(e) => void save({ window: Number(e.target.value) })}
          />
        </div>
        <div className="field">
          <label htmlFor={ids.budget}>Size budget (characters)</label>
          <input
            id={ids.budget}
            type="number"
            min={0}
            key={s.budget}
            defaultValue={s.budget}
            onBlur={(e) => void save({ budget: Number(e.target.value) })}
          />
        </div>
      </div>
      {error && (
        <p className="callout crit" role="alert">
          {error}
        </p>
      )}
    </WriteFieldset>
  );
  return (
    <details className="sunken" data-testid="brief-settings" ref={box}>
      <summary>Brief settings</summary>
      {fields}
    </details>
  );
}

/**
 * Relevant to Session (SB-10, SM-10): what matters for the chapter being
 * written, from the Writing picker, else a story year and point of view
 * (SB-1). The chapter heads it, then the scene note, the characters as tiles,
 * the world events strip and the cultural context, with the rest of the
 * selection folded below. It is the SB-2 selection (SB-3), shown live.
 */
/** EX-2: the last sitting as it was when this bible opened in this window, asked once per open. */
let lastAsked: { key: string; last: Promise<Sitting | null> } | null = null;

/**
 * EX-2: the Last sitting line under the bookmark, read once when the bible
 * opens (one sitting of the undo provider) and never during the sitting,
 * since it is about the one before. Null while it loads, when the channel is
 * not there, or when the last sitting changed nothing.
 */
function useLastSittingLine(on: boolean): string | null {
  const { bible, startedAt } = useUndo();
  const may = useCapabilities()('sitting.last') && on;
  const key = `${bible ?? ''} ${startedAt}`;
  const [got, setGot] = useState<{ key: string; line: string | null } | null>(null);
  useEffect(() => {
    if (!bible || !may) return;
    if (lastAsked?.key !== key) {
      lastAsked = {
        key,
        last: call('sitting.last', {}).then(
          (r) => r.last,
          () => null,
        ),
      };
    }
    let live = true;
    void lastAsked.last.then((last) => {
      if (live) setGot({ key, line: lastSittingLine(last, new Date()) });
    });
    return () => {
      live = false;
    };
  }, [bible, may, key]);
  return got?.key === key ? got.line : null;
}

export function RelevantView({
  onOpen,
  onBackstory,
  onOpenTree,
  onOpenPage,
}: {
  onOpen: OpenEntry;
  /** SM-10: Their backstory on a tile opens Backstory with that person picked. */
  onBackstory: (characterId: string) => void;
  /** IP-2: a tile's family line opens the tree at that person. */
  onOpenTree?: (characterId: string) => void;
  /** A58 U2: the phone opens a notebook page as a page of its own. */
  onOpenPage?: (pageId: string) => void;
}) {
  const story = useStoryTime();
  const time = story.time ?? { year: story.year };
  const characters = useEntries('characters');
  const [pov, setPov] = useState<string | null>(null);
  const [bump, setBump] = useState(0);
  const [placeIds, setPlaceIds] = useState<string[]>([]);
  const [characterIds, setCharacterIds] = useState<string[]>([]);
  const input = useSessionInput(pov, { placeIds, characterIds });
  // SB-9, IP-2: Remove and Keep, kept for the bible.
  const { overrides, remove, keep } = useOverrides(input);
  const { result, error } = useSelection(input, overrides, bump);
  const povId = useId();
  const writingId = useId();
  const strands = useStrandOptions();
  const sel: SelectionView | null = result?.selection ?? null;
  // A56 (FN-9): a page from the notebook opens across the desk; Close comes back.
  const [notebookPage, setNotebookPage] = useState<string | null>(null);
  // A58 U2: the phone keeps the chapter picker in view, showing the chapter picked.
  const phone = usePhone();
  const picked = strands.find(
    (o) => o.chapterId === time.chapterId && (!time.strandId || o.strandId === time.strandId),
  );
  const { imprint, plainNames } = useImprint();
  const writing = time.chapterId ? { chapterId: time.chapterId, strandId: time.strandId } : null;
  // DS-9: with an input, the sentence waits for its selection; with none it is the year alone.
  const bookmark = useBookmark(sel ? deskStrand(sel, writing) : undefined, time.year);
  const showBookmark = !input || !!sel;
  const lastSitting = useLastSittingLine(!phone);
  // DS-10: the lectern reads what the desk shows while the desk is open.
  useEffect(() => {
    setDeskPick({ input, overrides });
  }, [input, overrides]);
  useEffect(() => () => setDeskPick(null), []);

  if (notebookPage) {
    return (
      <div className="ws-wide stack" data-testid="relevant-view">
        <NotebookPageView id={notebookPage} onOpen={onOpen} onClose={() => setNotebookPage(null)} />
      </div>
    );
  }

  return (
    <div className="ws-wide stack" data-testid="relevant-view">
      {phone ? (
        // DS-17: the phone keeps its own heading.
        <div className="row">
          <h2>Relevant to Session</h2>
          {sel && <span className="chip time">{sel.year}</span>}
        </div>
      ) : (
        <>
          <div className="row desk-title">
            {/* DS-5: the title follows the rail's name for this screen. */}
            <h2 className="display-lg">{railName('desk', imprint, plainNames)}</h2>
            <span
              className={`chip desk-chip${time.chapterId ? ' now' : ''}`}
              data-testid="desk-writing-now"
            >
              {time.chapterId ? 'Writing now' : 'No chapter'}
            </span>
            <div className="desk-actions">
              <button
                type="button"
                className="btn primary"
                aria-keyshortcuts="Meta+Shift+L"
                onClick={(e) => openLectern(e.currentTarget)}
                data-testid="open-lectern"
              >
                Open the lectern <kbd>{keys('lectern')}</kbd>
              </button>
            </div>
          </div>
          {showBookmark && (
            <p className="verse desk-bookmark" data-testid="bookmark">
              {bookmark}
              <DeskAlbum />
            </p>
          )}
          {lastSitting && (
            <p className="body desk-last-sitting" data-testid="last-sitting">
              {lastSitting}
            </p>
          )}
        </>
      )}
      {(!time.chapterId || phone) && (
        <div className="field narrow">
          {/* A57: the chapter picker in place, not a sentence pointing at Writing. */}
          <label htmlFor={writingId}>Chapter</label>
          <select
            id={writingId}
            value={phone ? (picked?.key ?? '') : ''}
            onChange={(e) => {
              const s = strands.find((o) => o.key === e.target.value);
              if (!s && phone) story.set({ year: time.year });
              if (s) {
                story.set({
                  year: s.year ?? time.year,
                  chapterId: s.chapterId,
                  strandId: s.strandId,
                });
              }
            }}
            data-testid="relevant-writing"
          >
            <option value="">No chapter</option>
            {strands.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
          <label htmlFor={povId} hidden={!!time.chapterId}>
            Point of view in {time.year}
          </label>
          <select
            id={povId}
            hidden={!!time.chapterId}
            value={pov ?? ''}
            onChange={(e) => setPov(e.target.value || null)}
          >
            <option value="">No point of view</option>
            {[...characters]
              .sort((a, b) => characterName(a).localeCompare(characterName(b)))
              .map((c) => (
                <option key={c._id} value={c._id}>
                  {characterName(c)}
                </option>
              ))}
          </select>
          {pov && !time.chapterId && (
            <PovExtras
              pov={pov}
              placeIds={placeIds}
              characterIds={characterIds}
              onPlaces={setPlaceIds}
              onCharacters={setCharacterIds}
            />
          )}
        </div>
      )}
      {error && (
        <p className="callout crit" role="alert">
          {error}
        </p>
      )}
      {time.chapterId && !sel && !error && <p className="lede">Loading the selection.</p>}
      {sel && (
        <RelevantBody
          selection={sel}
          onOpen={onOpen}
          onBackstory={onBackstory}
          onOpenTree={onOpenTree}
          onRemove={remove}
          onKeep={keep}
          onOpenPage={onOpenPage ?? setNotebookPage}
          writing={writing}
        />
      )}
      <BriefSettings onChanged={() => setBump((n) => n + 1)} />
    </div>
  );
}
