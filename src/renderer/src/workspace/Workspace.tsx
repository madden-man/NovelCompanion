import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ENTRY_COLLECTIONS, collectionInfo } from '../../../shared/schema';
import type { EntryCollection } from '../../../shared/schema';
import { DataProvider } from './data';
import { EntryPane } from './editor';
import { NotebookPageView } from './notebook';
import { RelevantView, useLecternShortcut } from './sessions/relevant';
import { OverridesBible } from './sessions/overrides';
import { QuestionsView } from './sessions/SessionsView';
import { ContinuityView } from './sessions/ContinuityView';
import type { ContinuityTab } from './sessions/ContinuityView';
import { TopBar } from './TopBar';
import { SearchView } from './search';
import { ReviewQueue } from './review';
import { NotebookTray } from './tray';
import { UndoNotice, UndoProvider, useUndo } from './undo';
import { UndoControls } from './undoControls';
import { StoryTimeProvider, formatMoment, useStoryTime } from './storyTime';
import { StoryTimeDialog, useStrandOptions } from './timeline/StoryTimeDialog';
import { TimelineView } from './timeline/TimelineView';
import { BackstoryView } from './backstory/BackstoryView';
import { useOpenBackstory } from './backstory/nav';
import { useYearView } from './timeline/common';
import { TreeView } from './tree/TreeView';
import { OutlineView } from './plot';
import { useOpenOutline } from './outline/nav';
import { ZhNavProvider } from './Zh';
import { EntryList, ListsView, NewEntryForm, TrashView } from './views';
import { CulturalDataView, GlossaryTable, PlacesView, RomanizationView } from './culture';
import type { CultureTab } from './culture';
import { WritingToolsScreen } from './words';
import { BackupsView } from './backups';
import { AskClaudeButton, ClaudePanelGate, useClaudeNavigation } from './claude';
import { CaptureBox, CaptureButton } from './capture';
import { SettingsView } from './settings';
import { call } from '../api';
import { useCapabilities } from '../capabilities';
import { AppMenu } from './AppMenu';
import { EditableGallery } from './editable/Gallery';
import { usePhone } from '../phone';
import { ImprintProvider, useImprint } from '../appearance';
import { railName } from '../../../shared/imprints';
import type { RailScreen } from '../../../shared/imprints';
import { PhoneFrame } from './phone/PhoneFrame';
import type { PhoneChooser } from './phone/PhoneFrame';
import './shell.css';

type View =
  | {
      kind: 'section';
      collection: EntryCollection;
      selected: string | null;
      creating: boolean;
      /** A57: the name typed in the find-or-add box, for the new entry's form. */
      preset?: Record<string, unknown>;
    }
  | { kind: 'search' }
  | { kind: 'tree'; focus?: string }
  /** SM-8: the World events grid. */
  | { kind: 'timeline' }
  | { kind: 'backstory'; characterId?: string; at?: number; momentId?: string }
  | { kind: 'outline' }
  /** SM-9: one row per character; SM-10's Their backstory picks the person. */
  /** SM-11: the alignment check (CC-1 to CC-5) with the manuscript (MS-1 to MS-5) as a second tab. */
  | { kind: 'continuity'; tab: ContinuityTab; chapterId?: string; openFlow?: boolean }
  /** SM-11: the open questions (OQ-1). */
  | { kind: 'questions' }
  /** SM-11: cultural entries by community, and the era states. */
  | { kind: 'culture'; tab: CultureTab }
  /** A42, WT-1: synonyms, rhymes and related words. */
  | { kind: 'words' }
  /** SM-10, DS-9: Relevant to Session, the Desk: first in the rail and the screen a bible opens on. */
  | { kind: 'relevant' }
  | { kind: 'trash' }
  | { kind: 'lists' }
  | { kind: 'review' }
  /** A56 (FN-1): the facts drawn from the phone's notebook, waiting for File it. */
  | { kind: 'tray' }
  | { kind: 'backups' }
  | { kind: 'settings' }
  | { kind: 'bibles' }
  /** A55 (NB-8): a notebook page found by search, across the screen; Close goes back. */
  | { kind: 'notebook'; id: string; back: View }
  /** PC-1, GL-1, GL-3: the reference views that left the rail, in the App menu. */
  | { kind: 'places' }
  | { kind: 'romanization' }
  | { kind: 'glossary' };

type Simple = Extract<
  View['kind'],
  | 'search'
  | 'review'
  | 'tray'
  | 'backups'
  | 'lists'
  | 'trash'
  | 'bibles'
  | 'settings'
  | 'places'
  | 'romanization'
  | 'glossary'
>;

/** SM-6: the App menu, so nothing that left the rail is lost. */
const APP_MENU: { label: string; items: { label: string; kind: Simple }[] }[] = [
  {
    label: 'Manage',
    items: [
      { label: 'Search and filters', kind: 'search' },
      { label: 'Review queue', kind: 'review' },
      { label: 'From the notebook', kind: 'tray' },
      { label: 'Backups', kind: 'backups' },
      { label: 'Lists', kind: 'lists' },
      { label: 'Trash', kind: 'trash' },
      { label: 'Bibles', kind: 'bibles' },
      { label: 'Settings', kind: 'settings' },
    ],
  },
  {
    label: 'Reference',
    items: [
      { label: 'Place tree', kind: 'places' },
      { label: 'Romanization', kind: 'romanization' },
      { label: 'Glossary table', kind: 'glossary' },
    ],
  },
];

/** The app frame for an open bible: the top bar, the ten screens in the rail, the screen (A43: no inspector column). */
export function Workspace(props: { bibleId: string; bibles: ReactNode; chooser?: PhoneChooser }) {
  const phone = usePhone();
  return (
    <ImprintProvider bible={props.bibleId}>
      <DataProvider key={props.bibleId}>
        <UndoProvider key={props.bibleId} bible={props.bibleId}>
          <StoryTimeProvider key={props.bibleId}>
            <OverridesBible id={props.bibleId} />
            {phone ? (
              <PhoneFrame bible={props.bibleId} chooser={props.chooser} />
            ) : (
              <Frame bibles={props.bibles} />
            )}
          </StoryTimeProvider>
        </UndoProvider>
      </DataProvider>
    </ImprintProvider>
  );
}

/** A50: Backstory with everyone, asked for now, so an open person's timeline goes back too. */
function everyoneOnBackstory(): View {
  return { kind: 'backstory', at: Date.now() };
}

/** A58 (PH-5): the App menu screens whose channel works on the desk only. */
const DESK_SCREENS = {
  review: 'proposal.list',
  tray: 'tray.state',
  backups: 'snapshot.list',
} as const;

function Frame({ bibles }: { bibles: ReactNode }) {
  const can = useCapabilities();
  // DS-9: a bible opens on the Desk.
  const [view, setView] = useState<View>({ kind: 'relevant' });
  // DS-5: the rail and the screen titles wear the imprint's vocabulary.
  const { imprint, plainNames } = useImprint();
  const name = (screen: RailScreen) => railName(screen, imprint, plainNames);
  const [query, setQuery] = useState('');
  const frame = useRoomChrome();

  // A50: moments have one door, Backstory. A moment opens there on its person with its dialog
  // open (Backstory finds whose it is), and the moments list is Backstory itself.
  const open = (collection: EntryCollection, id: string) =>
    setView(
      collection === 'moments'
        ? { kind: 'backstory', momentId: id, at: Date.now() }
        : { kind: 'section', collection, selected: id, creating: false },
    );
  const openSection = (collection: EntryCollection) =>
    setView(
      collection === 'moments'
        ? everyoneOnBackstory()
        : { kind: 'section', collection, selected: null, creating: false },
    );
  useOpenBackstory((characterId, at, momentId) =>
    setView({ kind: 'backstory', characterId, at, momentId }),
  );
  useOpenOutline(() => setView({ kind: 'outline' }));
  useClaudeNavigation({
    settings: () => setView({ kind: 'settings' }),
    review: () => setView({ kind: 'review' }),
    entry: open,
  });

  const railButton = (screen: RailScreen, active: boolean, onClick: () => void) => (
    <button
      key={screen}
      type="button"
      data-screen={screen}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
    >
      {name(screen)}
    </button>
  );

  return (
    <ZhNavProvider value={open}>
      <CloseFlush />
      <CaptureBox />
      {useLecternShortcut()}
      <div className="ws-frame" data-testid="workspace" ref={frame}>
        <TopBar
          relevantActive={view.kind === 'relevant'}
          onRelevant={() => setView({ kind: 'relevant' })}
        />
        <nav className="rail ws-rail" aria-label="Sections" data-testid="rail">
          <div className="field rail-search">
            <label className="sr-only" htmlFor="rail-search">
              Search the bible
            </label>
            <input
              id="rail-search"
              type="search"
              placeholder="Search the bible"
              autoComplete="off"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setView({ kind: 'search' });
              }}
            />
          </div>
          <div className="rail-group rail-main" data-testid="rail-main">
            {railButton('desk', view.kind === 'relevant', () => setView({ kind: 'relevant' }))}
            {railButton(
              'characters',
              view.kind === 'section' && view.collection === 'characters',
              () => openSection('characters'),
            )}
            {railButton('tree', view.kind === 'tree', () => setView({ kind: 'tree' }))}
            {railButton('outline', view.kind === 'outline', () => setView({ kind: 'outline' }))}
            {railButton('timeline', view.kind === 'timeline', () => setView({ kind: 'timeline' }))}
            {/* A50: Backstory again from the rail is everyone, also from a person's timeline. */}
            {railButton('backstory', view.kind === 'backstory', () =>
              setView(everyoneOnBackstory()),
            )}
            {can('continuity.findings') &&
              railButton('continuity', view.kind === 'continuity', () =>
                setView({ kind: 'continuity', tab: 'alignment' }),
              )}
            {railButton('questions', view.kind === 'questions', () =>
              setView({ kind: 'questions' }),
            )}
            {railButton('culture', view.kind === 'culture', () =>
              setView({ kind: 'culture', tab: 'communities' }),
            )}
            {railButton('words', view.kind === 'words', () => setView({ kind: 'words' }))}
          </div>
          <AppMenu
            groups={[
              ...APP_MENU.map((g) => ({
                label: g.label,
                items: g.items
                  .filter(
                    (it) =>
                      !(it.kind in DESK_SCREENS) ||
                      can(DESK_SCREENS[it.kind as keyof typeof DESK_SCREENS]),
                  )
                  .map((it) => ({
                    label: it.label,
                    active: view.kind === it.kind,
                    onSelect: () => setView({ kind: it.kind }),
                  })),
              })),
              // IP-13: every collection has a door, its section list with New and rename in place.
              // A50: but moments, whose door is Backstory.
              {
                label: 'All sections',
                items: ENTRY_COLLECTIONS.filter((c) => c !== 'moments').map((c) => ({
                  label: collectionInfo[c].plural,
                  active: view.kind === 'section' && view.collection === c,
                  onSelect: () => openSection(c),
                })),
              },
            ]}
          />
        </nav>
        {view.kind === 'section' ? (
          <>
            <EntryList
              collection={view.collection}
              title={view.collection === 'characters' ? name('characters') : undefined}
              selected={view.selected}
              autoOpen={!view.creating}
              onAutoOpen={(id) =>
                // A click that landed first (New, a row) wins over the list opening an entry.
                setView((v) =>
                  v.kind === 'section' &&
                  v.collection === view.collection &&
                  !v.selected &&
                  !v.creating
                    ? { ...v, selected: id }
                    : v,
                )
              }
              onSelect={(id) =>
                setView({ ...view, selected: id, creating: false, preset: undefined })
              }
              onNew={(preset) => setView({ ...view, selected: null, creating: true, preset })}
            />
            {view.creating ? (
              <>
                <NewEntryForm
                  key={`${view.collection}:${JSON.stringify(view.preset ?? null)}`}
                  collection={view.collection}
                  preset={view.preset}
                  onCreated={(id) =>
                    setView({ ...view, selected: id, creating: false, preset: undefined })
                  }
                  onCancel={() => setView({ ...view, creating: false, preset: undefined })}
                />
              </>
            ) : view.selected ? (
              <EntryPane
                key={`${view.collection}:${view.selected}`}
                collection={view.collection}
                id={view.selected}
                onOpen={open}
                onClosed={() => setView({ ...view, selected: null })}
                onWritten={(chapterId) =>
                  setView({ kind: 'continuity', tab: 'manuscript', chapterId, openFlow: true })
                }
                onOpenTree={(focus) => setView({ kind: 'tree', focus })}
              />
            ) : (
              // A57: the list opens the last entry, or the first; an empty section says so in the list.
              <div className="ws-editor empty-editor stack" data-testid="empty-editor" />
            )}
          </>
        ) : view.kind === 'search' ? (
          <div className="ws-wide-area">
            <SearchView
              query={query}
              onQuery={setQuery}
              onOpen={open}
              onOpenSection={openSection}
              onOpenNotebook={(id) => setView({ kind: 'notebook', id, back: view })}
            />
          </div>
        ) : view.kind === 'notebook' ? (
          <div className="ws-wide-area">
            <div className="ws-wide">
              <NotebookPageView id={view.id} onOpen={open} onClose={() => setView(view.back)} />
            </div>
          </div>
        ) : view.kind === 'tree' ? (
          <TreeView onOpen={open} focus={view.focus} title={name('tree')} />
        ) : view.kind === 'timeline' ? (
          <TimelineView title={name('timeline')} />
        ) : view.kind === 'backstory' ? (
          <BackstoryView
            title={name('backstory')}
            characterId={view.characterId}
            momentId={view.momentId}
            openedAt={view.at}
            onOpen={open}
          />
        ) : view.kind === 'outline' ? (
          <OutlineView onOpen={open} title={name('outline')} />
        ) : view.kind === 'questions' ? (
          <QuestionsView />
        ) : view.kind === 'culture' ? (
          <CulturalDataView
            title={name('culture')}
            tab={view.tab}
            onTab={(tab) => setView({ kind: 'culture', tab })}
          />
        ) : view.kind === 'words' ? (
          <WritingToolsScreen title={name('words')} />
        ) : view.kind === 'places' || view.kind === 'romanization' || view.kind === 'glossary' ? (
          <ReferenceScreen key={view.kind} kind={view.kind} />
        ) : (
          <div className="ws-wide-area">
            {view.kind === 'trash' && <TrashView onOpen={open} />}
            {view.kind === 'lists' && <ListsView />}
            {view.kind === 'review' && <ReviewQueue />}
            {view.kind === 'tray' && <NotebookTray />}
            {view.kind === 'backups' && <BackupsView />}
            {view.kind === 'settings' && <SettingsView />}
            {view.kind === 'bibles' && <div className="ws-wide stack">{bibles}</div>}
            {view.kind === 'relevant' && (
              <RelevantView
                onOpen={open}
                onBackstory={(characterId) => setView({ kind: 'backstory', characterId })}
                onOpenTree={(focus) => setView({ kind: 'tree', focus })}
              />
            )}
            {view.kind === 'continuity' && (
              <ContinuityView
                key={view.chapterId ?? ''}
                tab={view.tab}
                chapterId={view.chapterId}
                openFlow={view.openFlow}
                onTab={(tab) => setView({ kind: 'continuity', tab, chapterId: view.chapterId })}
                onOpen={open}
              />
            )}
          </div>
        )}
        <StatusBar />
        <StoryTimeGate onOpen={open} />
        {can('claude.status') && <ClaudePanelGate />}
        <EditableGallery />
      </div>
    </ZhNavProvider>
  );
}

/**
 * DS-4: the room's chrome, measured. The panels between the top bar and the
 * status bar scroll within `100vh - --ws-chrome`; the chrome is everything
 * above the frame (the app header, any banner) plus the top bar, which grows
 * to hold the dial, plus the status bar. `--ws-top` lets the frame reach the
 * window's foot.
 */
function useRoomChrome() {
  const frame = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = frame.current;
    const top = el?.querySelector<HTMLElement>(':scope > .ws-topbar');
    const status = el?.querySelector<HTMLElement>(':scope > .ws-status');
    if (!el || !top || !status) return;
    const measure = () => {
      const above = el.getBoundingClientRect().top + window.scrollY;
      el.style.setProperty('--ws-top', `${above}px`);
      el.style.setProperty('--ws-chrome', `${above + top.offsetHeight + status.offsetHeight}px`);
    };
    measure();
    const watch = new ResizeObserver(measure);
    for (const box of [top, status, el.parentElement ?? el]) watch.observe(box);
    window.addEventListener('resize', measure);
    return () => {
      watch.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);
  return frame;
}

/**
 * When the window closes or the app quits, main asks the page to save its
 * pending edits first; `app.flushed` tells main it may close.
 */
function CloseFlush() {
  const { flush } = useUndo();
  useEffect(
    () =>
      window.api.on('app.closeRequested', () => {
        void flush()
          .catch(() => undefined)
          .finally(() => void call('app.flushed', {}));
      }),
    [flush],
  );
  return null;
}

/** PC-1, GL-1, GL-3: the place tree, romanization and glossary table; a picked row opens in place (A43). */
function ReferenceScreen({ kind }: { kind: 'places' | 'romanization' | 'glossary' }) {
  return (
    <div className="ws-wide-area">
      {kind === 'places' && <PlacesView />}
      {kind === 'romanization' && <RomanizationView />}
      {kind === 'glossary' && <GlossaryTable />}
    </div>
  );
}

function StoryTimeGate({ onOpen }: { onOpen: (collection: EntryCollection, id: string) => void }) {
  const story = useStoryTime();
  return story.dialogOpen ? <StoryTimeDialog onOpen={onOpen} /> : null;
}

/**
 * TM-3: the current story time, its era, and the chapter being written, on
 * every screen. A43: what the last undo or redo did, or why it could not (ED-3).
 * DS-4, DS-7: the ribbon line, with Undo, Redo, This sitting, Ask Claude and
 * Add as quiet buttons at its right.
 */
function StatusBar() {
  const can = useCapabilities();
  const story = useStoryTime();
  const time = story.time ?? { year: story.year };
  const view = useYearView(time);
  const strands = useStrandOptions();
  const strand = strands.find(
    (s) => s.chapterId === story.time?.chapterId && s.strandId === story.time?.strandId,
  );
  return (
    <footer className="statusbar ws-status" aria-label="Status" data-testid="status-bar">
      <span data-testid="status-time">
        <strong>Story time {formatMoment(time)}</strong>
        {view?.era ? `, ${view.era.name}` : ''}
        {story.time ? '' : ' (from the current position, not set)'}
      </span>
      {strand && <span data-testid="status-strand">Writing: {strand.label}</span>}
      <span className="status-undo" role="status" aria-live="polite">
        <UndoNotice />
      </span>
      <button type="button" className="btn small" onClick={story.openDialog}>
        Story time <kbd>Cmd T</kbd>
      </button>
      <div className="status-actions">
        <UndoControls />
        {can('claude.status') && <AskClaudeButton />}
        <CaptureButton />
      </div>
    </footer>
  );
}
