import { useEffect, useMemo, useState } from 'react';
import { chapterNumbers } from '../../../shared/domain/numbering';
import { useEntries } from './data';
import { useStoryTime } from './storyTime';
import './ribbon.css';

/** How long the ribbon takes to drop in or lift away (DESIGN.md "Motion", base). */
export const RIBBON_MS = 200;

const reducedMotion = () =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * A59 DS-8: the ribbon of the chapter being written. While the story time
 * names a chapter, a strip of the time colour hangs from the top bar's lower
 * edge at its right with a notched foot and the chapter's number upright in
 * it. It drops in when a chapter is picked or changes, and lifts away when
 * the chapter is cleared; under reduced motion it simply appears and goes.
 */
export function Ribbon() {
  const story = useStoryTime();
  const chapters = useEntries('chapters');
  const chapterId = story.time?.chapterId;
  const numbers = useMemo(() => chapterNumbers(chapters), [chapters]);
  const current = chapterId ? (numbers.get(chapterId) ?? null) : null;
  const [held, setHeld] = useState<number | null>(current);

  // A picked or changed chapter hangs at once; a cleared one stays while it lifts away.
  if (current !== null && current !== held) setHeld(current);
  const leaving = current === null && held !== null;

  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => setHeld(null), reducedMotion() ? 0 : RIBBON_MS);
    return () => clearTimeout(t);
  }, [leaving]);

  if (held === null) return null;
  return (
    <div
      key={held}
      className="ribbon"
      role="img"
      aria-label={`Writing chapter ${held}`}
      data-leaving={leaving || undefined}
      data-testid="ribbon"
    >
      <span className="eyebrow ribbon-number" aria-hidden="true">
        {held}
      </span>
    </div>
  );
}
