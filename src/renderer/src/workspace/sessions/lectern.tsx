import { useEffect, useId, useMemo, useRef, useSyncExternalStore } from 'react';
import { bookmarkAge, bookmarkSentence } from '../../../../shared/domain/bookmark';
import { stateIn } from '../../../../shared/domain/timeline';
import { entryTitle } from '../../../../shared/schema';
import { useChapterNumbers, useEntries } from '../data';
import { useFocusTrap } from '../focusTrap';
import { span } from '../timeline/common';
import { deskStrand, stripEvents } from './common';
import type { SelectionView } from './common';
import './lectern.css';
import { keys } from '../../../../shared/shortcuts';

type Strand = SelectionView['strands'][number];
type Writing = { chapterId?: string; strandId?: string } | null;

/**
 * DS-10: whether the lectern is open, and what had the focus when it opened,
 * kept outside React so the desk's button and Cmd Shift L from any screen
 * open the one lectern.
 */
let lectern: { open: boolean; from: HTMLElement | null } = { open: false, from: null };
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const emit = () => listeners.forEach((fn) => fn());

/** DS-10: open the lectern; focus goes back to `from` when it closes. */
export function openLectern(from: HTMLElement | null = null): void {
  if (lectern.open) return;
  lectern = { open: true, from };
  emit();
}

/** What gets the focus back once the lectern has left the page. */
let returnTo: HTMLElement | null = null;

/** DS-10: close the lectern; the page gives the focus back to what opened it as it goes. */
export function closeLectern(): void {
  if (!lectern.open) return;
  returnTo = lectern.from;
  lectern = { open: false, from: null };
  emit();
}

export function useLecternOpen(): boolean {
  return useSyncExternalStore(subscribe, () => lectern.open);
}

/**
 * DS-9: the bookmark sentence for the strand the desk shows, or for the story
 * year alone. "It is <year>" is always the story year (the dial's), so the
 * sentence and the dial never disagree when the year moves off the strand's.
 */
export function useBookmark(strand: Strand | undefined, year: number): string {
  const characters = useEntries('characters');
  const moments = useEntries('moments');
  const chapters = useEntries('chapters');
  return useMemo(() => {
    const chapter = strand?.chapterId
      ? chapters.find((c) => c._id === strand.chapterId)
      : undefined;
    const title = strand?.chapterId ? (chapter ? entryTitle(chapter) : strand.label) : null;
    const present =
      strand?.groups.find((g) => g.kind === 'characters')?.items.map((it) => it.id) ?? [];
    return bookmarkSentence({
      year,
      chapterTitle: title,
      povId: strand?.povCharacterId ?? null,
      presentIds: present,
      characters,
      moments,
    });
  }, [strand, year, chapters, characters, moments]);
}

/** The scene note as plain paragraphs: the lectern reads it, it never edits it. */
function plainParagraphs(md: string): string[] {
  return md
    .split(/\n\s*\n/)
    .map((p) =>
      p
        .split('\n')
        .map((l) => l.replace(/^\s*(#{1,6}\s+|[-*+]\s+|\d+\.\s+|>\s?)/, ''))
        .join(' ')
        .replace(/(\*\*|__|\*|_|`)(.+?)\1/g, '$2')
        .trim(),
    )
    .filter(Boolean);
}

/**
 * DS-10: the lectern, the desk as one reading page over the scrim. The
 * chapter number, the title, the bookmark sentence, the scene note, each
 * character present with their age and latest moment, the world events of the
 * window and the cultural lines, all plain text. Escape or Back to the desk
 * closes it.
 */
export function Lectern(props: {
  /** The selection is still loading: the page, its trap and Back show; the bookmark waits. */
  loading?: boolean;
  selection: SelectionView | null;
  writing: Writing;
  year: number;
  error?: string | null;
  onClose: () => void;
}) {
  const { selection: sel, onClose } = props;
  const page = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  useFocusTrap(page);
  // After the page is gone, so the focus trap no longer pulls the focus back in.
  useEffect(
    () => () => {
      const to = returnTo;
      returnTo = null;
      if (to?.isConnected) to.focus();
    },
    [],
  );
  const titleId = useId();
  const chapters = useEntries('chapters');
  const characters = useEntries('characters');
  const moments = useEntries('moments');
  const numbers = useChapterNumbers();
  const strand = sel ? deskStrand(sel, props.writing) : undefined;
  const bookmark = useBookmark(strand, props.year);

  useEffect(() => {
    back.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  // While loading, the chapter being written names the page already.
  const chapterId = strand?.chapterId ?? (props.loading ? props.writing?.chapterId : undefined);
  const chapter = chapterId ? chapters.find((c) => c._id === chapterId) : undefined;
  const number = chapter ? numbers.get(chapter._id) : undefined;
  const title = chapter ? entryTitle(chapter) || 'Untitled chapter' : (strand?.label ?? 'The desk');
  const note = typeof chapter?.sceneNote === 'string' ? plainParagraphs(chapter.sceneNote) : [];
  const year = strand?.year ?? props.year;
  const group = (k: string) => strand?.groups.find((g) => g.kind === k);
  const people = (group('characters')?.items ?? []).map((it) => {
    const person = characters.find((c) => c._id === it.id);
    const state = person ? stateIn(person, year) : it.state;
    const latest = moments
      .filter((m) => m.characterId === it.id && typeof m.year === 'number' && m.year <= year)
      .sort((a, b) => Number(a.year) - Number(b.year))
      .at(-1);
    const chinese =
      person && typeof person.names === 'object' && person.names
        ? String((person.names as Record<string, unknown>).chinese ?? '').trim()
        : '';
    return {
      id: it.id,
      name: person ? entryTitle(person) : it.title,
      chinese,
      age: state ? bookmarkAge(state) : null,
      latest: latest ? { year: Number(latest.year), title: entryTitle(latest).trim() } : null,
    };
  });
  const from = year - (sel?.window ?? 0);
  const to = year + (sel?.ahead ?? 0);
  const events = strand ? stripEvents(strand.groups, from, to) : [];
  const culture = group('culture')?.items ?? [];

  return (
    <div
      className="lectern-scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={page}
        className="lectern"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={props.loading || undefined}
        data-testid="lectern"
      >
        <header className="lectern-head">
          <span className="eyebrow" data-testid="lectern-eyebrow">
            {number !== undefined ? `Chapter ${number}` : 'No chapter'}
          </span>
          <h2 id={titleId} className="display-xl" data-testid="lectern-title">
            {title}
          </h2>
        </header>
        {!props.loading && (
          <p className="verse" data-testid="lectern-bookmark">
            {bookmark}
          </p>
        )}
        {props.error && (
          <p className="callout crit" role="alert">
            {props.error}
          </p>
        )}
        {note.length > 0 && (
          <section
            className="lectern-sec"
            data-testid="lectern-note"
            aria-labelledby={`${titleId}-n`}
          >
            <h3 id={`${titleId}-n`} className="eyebrow">
              What happens in this scene
            </h3>
            {note.map((p, i) => (
              <p key={i} className="verse">
                {p}
              </p>
            ))}
          </section>
        )}
        {people.length > 0 && (
          <section className="lectern-sec" aria-labelledby={`${titleId}-c`}>
            <h3 id={`${titleId}-c`} className="eyebrow">
              In this scene
            </h3>
            <ul className="lectern-list verse" data-testid="lectern-people">
              {people.map((p) => (
                <li key={p.id} data-id={p.id}>
                  {p.name}
                  {p.chinese && (
                    <>
                      {' '}
                      <span className="cjk" lang="zh">
                        {p.chinese}
                      </span>
                    </>
                  )}
                  {p.age && ` is ${p.age}.`}
                  {p.latest && (
                    <>
                      {' In '}
                      <span className="lectern-year">{p.latest.year}</span>,{' '}
                      {p.latest.title || 'a moment with no words yet'}.
                    </>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
        {strand && events.length > 0 && (
          <section className="lectern-sec" aria-labelledby={`${titleId}-w`}>
            <h3 id={`${titleId}-w`} className="eyebrow">
              World events, {span(from, to)}
            </h3>
            <ul className="lectern-list verse" data-testid="lectern-events">
              {events.map((e) => (
                <li key={e.id} data-id={e.id}>
                  <span className="lectern-year">{span(e.startYear, e.endYear)}</span> {e.title}
                </li>
              ))}
            </ul>
          </section>
        )}
        {culture.length > 0 && (
          <section className="lectern-sec" aria-labelledby={`${titleId}-x`}>
            <h3 id={`${titleId}-x`} className="eyebrow">
              Cultural context
            </h3>
            <ul className="lectern-list verse" data-testid="lectern-culture">
              {culture.map((it) => (
                <li key={it.id} data-id={it.id}>
                  {it.title}
                  {it.detail && ` ${it.detail}`}
                </li>
              ))}
            </ul>
          </section>
        )}
        <div className="lectern-foot">
          <button
            ref={back}
            type="button"
            className="btn"
            aria-keyshortcuts="Escape"
            onClick={onClose}
            data-testid="lectern-close"
          >
            Back to the desk <kbd>{keys('close')}</kbd>
          </button>
        </div>
      </div>
    </div>
  );
}
