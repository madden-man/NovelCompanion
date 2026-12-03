import { useId, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { KINDS, kindInfo, posText } from '../../../shared/domain/words';
import type { WordKind, WordResult } from '../../../shared/domain/words';
import { call, plainError } from '../api';
import { Sound } from './words/Sound';
import { YourWords } from './words/YourWords';
import { EmptyState } from './emptyState';
import './words.css';

type Shown = { kind: WordKind; word: string; results: WordResult[] };

/** EX-3: the syllables lookup is for the Sound tab's scan, so the Look up menu leaves it out. */
const LOOKUP_KINDS = KINDS.filter((k) => k.id !== 'syllables');

/**
 * WT-1: writing tools. Type a word, pick a lookup, and read the results from
 * Datamuse; any result word runs the same lookup again, so one word leads to
 * the next. The request goes through main (the renderer has no network).
 */
export function WritingToolsView() {
  const ids = { word: useId(), kind: useId() };
  const [word, setWord] = useState('');
  const [kind, setKind] = useState<WordKind>('synonyms');
  const [shown, setShown] = useState<Shown | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const input = useRef<HTMLInputElement | null>(null);

  const lookup = async (w: string, k: WordKind) => {
    const text = w.trim();
    if (!text) {
      input.current?.focus();
      return;
    }
    const n = ++seq.current;
    setBusy(true);
    setError(null);
    try {
      const r = await call('words.lookup', { kind: k, word: text });
      if (n !== seq.current) return;
      setShown({ kind: r.kind, word: r.word, results: r.results });
    } catch (e) {
      if (n !== seq.current) return;
      setError(plainError(e));
    } finally {
      if (n === seq.current) setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void lookup(word, kind);
  };

  /** A result word becomes the next lookup of the same kind. */
  const follow = (next: string) => {
    setWord(next);
    void lookup(next, kind);
  };

  const shownInfo = shown ? kindInfo(shown.kind) : null;

  return (
    <section className="stack writing-tools" aria-label="Writing tools" data-testid="writing-tools">
      <form className="words-form" onSubmit={submit} aria-label="Look up a word">
        <div className="field words-word">
          <label htmlFor={ids.word}>Word</label>
          <input
            id={ids.word}
            ref={input}
            value={word}
            maxLength={80}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setWord(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor={ids.kind}>Look up</label>
          <select id={ids.kind} value={kind} onChange={(e) => setKind(e.target.value as WordKind)}>
            {LOOKUP_KINDS.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="btn primary" disabled={busy || !word.trim()}>
          Look up
        </button>
      </form>
      {error && (
        <p className="callout crit" role="alert" data-testid="words-error">
          {error}
        </p>
      )}
      <div aria-live="polite" aria-busy={busy ? 'true' : 'false'} className="stack tight">
        {busy && (
          <p className="example-note" data-testid="words-busy">
            Looking up {word.trim()}.
          </p>
        )}
        {!busy && shown && shownInfo && (
          <>
            <h3 className="words-title">
              {shownInfo.label} for <span className="words-term">{shown.word}</span>
            </h3>
            {shown.results.length === 0 ? (
              <EmptyState
                testId="words-empty"
                sentence={`Datamuse has nothing for ${shown.word} under ${shownInfo.label.toLowerCase()}.`}
              />
            ) : shown.kind === 'definition' ? (
              <Definitions results={shown.results} />
            ) : (
              <Results shown={shown} syllables={shownInfo.syllables} onFollow={follow} />
            )}
          </>
        )}
      </div>
    </section>
  );
}

function Results(props: { shown: Shown; syllables: boolean; onFollow: (word: string) => void }) {
  const { shown } = props;
  return (
    <ul className="words-results" data-testid="words-results">
      {shown.results.map((r) => (
        <li key={r.word} className="words-result" data-word={r.word}>
          <button type="button" className="words-chip" onClick={() => props.onFollow(r.word)}>
            {r.word}
          </button>
          {(props.syllables && r.syllables !== null) || r.partsOfSpeech.length > 0 ? (
            <span className="words-meta">
              {props.syllables && r.syllables !== null && (
                <span data-testid="words-syllables">
                  {r.syllables} {r.syllables === 1 ? 'syllable' : 'syllables'}
                </span>
              )}
              {r.partsOfSpeech.length > 0 && (
                <span data-testid="words-pos">{r.partsOfSpeech.map(posText).join(', ')}</span>
              )}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function Definitions(props: { results: WordResult[] }) {
  const entries = props.results.filter((r) => (r.definitions?.length ?? 0) > 0);
  if (entries.length === 0) {
    return <EmptyState testId="words-empty" sentence="Datamuse has no definition for this word." />;
  }
  return (
    <div className="stack tight" data-testid="words-results">
      {entries.map((r) => (
        <div key={r.word} className="words-entry" data-word={r.word}>
          <p className="words-headword">
            <strong>{r.word}</strong>
            {r.syllables !== null && (
              <span className="words-meta">
                {r.syllables} {r.syllables === 1 ? 'syllable' : 'syllables'}
              </span>
            )}
          </p>
          <ol className="words-defs">
            {(r.definitions ?? []).map((d, i) => (
              <li key={i}>
                {d.pos && <span className="words-pos">{posText(d.pos)}</span>} {d.text}
              </li>
            ))}
          </ol>
        </div>
      ))}
    </div>
  );
}

/** EX-3, EX-4: the words screen's tabs, in this order in every imprint. */
export type WordsTab = 'yours' | 'lookup' | 'sound';

const TABS: { tab: WordsTab; label: string }[] = [
  { tab: 'yours', label: 'Your words' },
  { tab: 'lookup', label: 'Look up' },
  { tab: 'sound', label: 'Sound' },
];

/**
 * A42, SM-6: Writing tools as its own screen in the rail. EX-3, EX-4: on the
 * desk it has three tabs, Your words, Look up and Sound, with the
 * `screen-tabs` pattern of Cultural data. Without `onTab` (the phone) it is
 * the Look up screen alone, as before. Lookups change nothing in the bible.
 */
export function WritingToolsScreen(props: {
  title?: string;
  tab?: WordsTab;
  onTab?: (tab: WordsTab) => void;
  /** EX-4: a glossary term to open on Your words (one just added by "Add to glossary"). */
  termId?: string;
}) {
  const { title = 'Writing tools', onTab } = props;
  const tab = props.tab ?? 'yours';
  const refs = useRef<Partial<Record<WordsTab, HTMLButtonElement | null>>>({});
  const baseId = useId();
  if (!onTab) {
    return (
      <div className="ws-wide-area" data-testid="writing-tools-screen">
        <div className="ws-wide stack">
          <h2>{title}</h2>
          <WritingToolsView />
        </div>
      </div>
    );
  }
  const onKey = (e: ReactKeyboardEvent, i: number) => {
    let next: number | null = null;
    if (e.key === 'ArrowRight') next = i + 1;
    else if (e.key === 'ArrowLeft') next = i - 1;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = TABS.length - 1;
    if (next === null) return;
    e.preventDefault();
    const target = TABS[(next + TABS.length) % TABS.length]?.tab;
    if (!target) return;
    onTab(target);
    refs.current[target]?.focus();
  };
  const panel: ReactNode =
    tab === 'yours' ? (
      <YourWords termId={props.termId} />
    ) : tab === 'lookup' ? (
      <WritingToolsView />
    ) : (
      <Sound />
    );
  return (
    <div className="ws-wide-area" data-testid="writing-tools-screen" data-tab={tab}>
      <div className="ws-wide stack">
        <h2 id={`${baseId}-title`}>{title}</h2>
        <div className="screen-tabs" role="tablist" aria-labelledby={`${baseId}-title`}>
          {TABS.map((t, i) => (
            <button
              key={t.tab}
              ref={(el) => {
                refs.current[t.tab] = el;
              }}
              type="button"
              role="tab"
              id={`${baseId}-tab-${t.tab}`}
              aria-selected={tab === t.tab}
              aria-controls={`${baseId}-panel`}
              tabIndex={tab === t.tab ? 0 : -1}
              data-testid={`words-tab-${t.tab}`}
              onClick={() => onTab(t.tab)}
              onKeyDown={(e) => onKey(e, i)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div id={`${baseId}-panel`} role="tabpanel" aria-labelledby={`${baseId}-tab-${tab}`}>
          {panel}
        </div>
      </div>
    </div>
  );
}
