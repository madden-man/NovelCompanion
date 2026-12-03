import { useMemo } from 'react';
import { useEntries } from './data';
import { useStoryTime } from './storyTime';
import { useStrandOptions } from './timeline/StoryTimeDialog';

/**
 * A59 DS-6, PH-29: the year dial's range, on the desk and on the phone: every
 * birth, death and strand year, and the year shown.
 */
export function useYearBounds(): { min: number; max: number } {
  const story = useStoryTime();
  const characters = useEntries('characters');
  const strands = useStrandOptions();
  return useMemo(() => {
    const ys = [story.year, ...strands.map((s) => s.year).filter((y): y is number => y !== null)];
    for (const c of characters) {
      for (const d of [c.birth, c.death] as unknown[]) {
        if (d && typeof d === 'object' && 'year' in d)
          ys.push(Number((d as { year: number }).year));
      }
    }
    return { min: Math.min(...ys), max: Math.max(...ys) };
  }, [characters, strands, story.year]);
}
