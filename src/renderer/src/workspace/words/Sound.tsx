import { Fragment, useEffect, useId, useMemo, useState } from 'react';
import { entryTitle } from '../../../../shared/schema';
import { poemText } from '../../../../shared/domain/sound/poemText';
import { scanPoem } from '../../../../shared/domain/sound/scan';
import type { Scan } from '../../../../shared/domain/sound/scan';
import { call, plainError } from '../../api';
import { useChapterNumbers, useEntries } from '../data';
import { useUndo } from '../undo';
import { LockIcon } from '../sessions/Reimport';
import { EmptyState } from '../emptyState';
import { correct, scanOptions } from './soundLookups';
import { keepSource, keepTyped, soundSitting } from './soundSitting';

/** How long typing pauses before the typed lines are scanned again. */
const TYPING_PAUSE_MS = 300;

/**
 * EX-3: Sound. The poem is a chapter's manuscript text (read only, MS-5) or
 * lines typed into a box kept nowhere; the scan beside it gives each line its
 * end rhyme letter and syllable count, and each stanza its counts and
 * pattern. Nothing is sent to Claude.
 */
export function Sound() {
  const { bible } = useUndo();
  const sitting = soundSitting(bible);
  const ids = { poem: useId(), lines: useId() };
  const chapters = useEntries('chapters');
  const numbers = useChapterNumbers();
  // In the order of their numbers, which break a reading-order tie as the rest of the app does.
  const sorted = useMemo(
    () =>
      [...chapters].sort(
        (a, b) =>
          (numbers.get(a._id) ?? Number.MAX_SAFE_INTEGER) -
          (numbers.get(b._id) ?? Number.MAX_SAFE_INTEGER),
      ),
    [chapters, numbers],
  );
  const [source, setSource] = useState(sitting.source);
  const [typed, setTyped] = useState(sitting.typed);
  const [scannedTyped, setScannedTyped] = useState(sitting.typed);

  const chapter = source ? (sorted.find((c) => c._id === source) ?? null) : null;
  const chapterName = (c: (typeof sorted)[number]) => {
    const n = numbers.get(c._id);
    return n === undefined ? entryTitle(c) : `Chapter ${n}, ${entryTitle(c)}`;
  };
  const chapterText = useMemo(() => (chapter ? poemText(chapter.manuscriptText) : ''), [chapter]);

  // The typed lines are scanned on a pause in typing; a chapter at once.
  useEffect(() => {
    const t = window.setTimeout(() => setScannedTyped(typed), TYPING_PAUSE_MS);
    return () => window.clearTimeout(t);
  }, [typed]);

  const text = source ? chapterText : scannedTyped;
  // Each Datamuse answer kept raises the tick, and the scan reads the caches again.
  const [, setTick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const scan = scanPoem(text, scanOptions(sitting));

  // EX-3: after the local scan shows, Datamuse corrects the counts and the rhymes.
  useEffect(() => {
    if (!text.trim()) return;
    let live = true;
    void correct(
      text,
      sitting,
      async (kind, word) => (await call('words.lookup', { kind, word })).results,
      () => {
        if (live) setTick((t) => t + 1);
      },
      () => live,
    ).then(({ asked, error: failure }) => {
      if (!live) return;
      if (failure) setError(plainError(failure));
      else if (asked > 0) setError(null);
    });
    return () => {
      live = false;
    };
  }, [text, sitting]);

  const pick = (next: string) => {
    keepSource(bible, next);
    setSource(next);
  };
  const type = (next: string) => {
    keepTyped(bible, next);
    setTyped(next);
  };

  return (
    <div className="sound" data-testid="sound">
      <div className="sound-source stack">
        <div className="field">
          <label htmlFor={ids.poem}>Poem</label>
          <select
            id={ids.poem}
            value={chapter ? source : ''}
            data-testid="sound-poem"
            onChange={(e) => pick(e.target.value)}
          >
            <option value="">Typed lines</option>
            {sorted.map((c) => (
              <option key={c._id} value={c._id}>
                {chapterName(c)}
              </option>
            ))}
          </select>
        </div>
        {chapter ? (
          <div className="stack tight">
            <span className="caption row tight sound-lock" data-testid="sound-locked">
              <LockIcon />
              Manuscript text
            </span>
            {chapterText ? (
              <div
                className="verse sound-ms-text"
                data-testid="sound-manuscript"
                tabIndex={0}
                aria-label="Manuscript text, read only"
              >
                {chapterText}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="field">
            <label htmlFor={ids.lines}>Lines</label>
            <textarea
              id={ids.lines}
              className="verse sound-text"
              data-testid="sound-text"
              rows={14}
              spellCheck={false}
              value={typed}
              onChange={(e) => type(e.target.value)}
            />
          </div>
        )}
      </div>
      <section className="sound-scan stack tight" aria-label="Scan" data-testid="sound-scan">
        {error && (
          <p className="callout crit" role="alert" data-testid="words-error">
            {error}
          </p>
        )}
        {text.trim() === '' ? (
          <EmptyState
            className="sound-empty"
            testId="sound-empty"
            sentence={chapter ? `${chapterName(chapter)} has no manuscript text.` : 'No lines yet.'}
          />
        ) : (
          <ScanTable scan={scan} />
        )}
      </section>
    </div>
  );
}

/** EX-3: one row per line (letter, line, count), a thin row per blank line, a caption under each stanza. */
function ScanTable({ scan }: { scan: Scan }) {
  const estimated = scan.lines.some((l) => !l.blank && l.estimated);
  const stanzaAt = new Map(scan.stanzas.map((s) => [s.to, s]));
  return (
    <table className="sound-table">
      <thead>
        <tr>
          <th scope="col" className="label sound-letter-head">
            Rhyme
          </th>
          <th scope="col" className="label">
            Line
          </th>
          <th scope="col" className="label sound-count-head" data-testid="sound-head">
            {estimated ? 'Syllables, estimated' : 'Syllables'}
          </th>
        </tr>
      </thead>
      <tbody>
        {scan.lines.map((l, i) => {
          const stanza = stanzaAt.get(i);
          return (
            <Fragment key={i}>
              {l.blank ? (
                <tr className="sound-blank" aria-hidden="true">
                  <td colSpan={3} />
                </tr>
              ) : (
                <tr className="sound-row" data-line={i}>
                  <td className="label sound-letter" data-testid="sound-letter">
                    {l.letter}
                  </td>
                  <td className="verse sound-line" data-testid="sound-line">
                    {l.text}
                  </td>
                  <td className="numeral sound-count" data-testid="sound-count">
                    {l.syllables}
                  </td>
                </tr>
              )}
              {stanza && (
                <tr className="sound-stanza-row">
                  <td />
                  <td colSpan={2} className="caption sound-stanza" data-testid="sound-stanza">
                    <span data-testid="sound-stanza-counts">{stanza.counts}</span>{' '}
                    <span data-testid="sound-stanza-pattern">{stanza.pattern}</span>
                  </td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}
