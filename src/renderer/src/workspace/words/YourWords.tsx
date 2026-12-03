import { useId, useMemo, useState } from 'react';
import { GlossaryTable } from '../culture';
import { useEntries, useList } from '../data';
import { RomanizationSystems } from '../romanizationSystems';

/**
 * EX-4: Your words, the words screen's first tab. The glossary table (GL-1 to
 * GL-3, its editors under the row) and the romanization systems, moved from
 * Cultural data. A Language row of chips, Everything first and then one per
 * language found among the live terms, narrows the table. `termId` opens a
 * term's editor at once (a term just added by "Add to glossary").
 */
export function YourWords({ termId }: { termId?: string }) {
  const terms = useEntries('glossaryTerms');
  const languages = useList('languages');
  const [picked, setPicked] = useState<string | null>(null);
  const labelId = useId();

  const found = useMemo(() => {
    const ids = new Set(
      terms.map((t) => (typeof t.language === 'string' ? t.language : '')).filter(Boolean),
    );
    // A term whose language left the list shows under Everything only (no ID is printed).
    return (languages?.items ?? [])
      .filter((i) => ids.has(i.id))
      .map((i) => ({ id: i.id, label: i.label }));
  }, [terms, languages]);

  const noLanguage = languages !== undefined && languages.items.length === 0;
  // A language no live term has any more falls back to Everything.
  const language = picked && found.some((l) => l.id === picked) ? picked : null;

  return (
    <div className="stack your-words">
      {found.length > 0 && (
        <div
          className="ww-languages"
          role="group"
          aria-labelledby={labelId}
          data-testid="glossary-language"
        >
          <span id={labelId} className="label ww-languages-label">
            Language
          </span>
          {[{ id: null, label: 'Everything' }, ...found].map((l) => (
            <button
              key={l.id ?? ''}
              type="button"
              className="label ww-chip"
              aria-pressed={language === l.id}
              data-language={l.id ?? ''}
              onClick={() => setPicked(l.id)}
            >
              {l.label}
            </button>
          ))}
        </div>
      )}
      <GlossaryTable embedded language={language} openTerm={termId} />
      {/* With no language yet the table offers the one New language row; the systems would repeat it. */}
      {!noLanguage && (
        <section className="stack" aria-labelledby={`${labelId}-roman`}>
          <h3 id={`${labelId}-roman`}>Romanization</h3>
          <RomanizationSystems testId="romanization-systems" />
        </section>
      )}
    </div>
  );
}
