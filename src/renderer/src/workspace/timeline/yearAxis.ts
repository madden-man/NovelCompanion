import { useState } from 'react';
import { spanExtent, yearMid, yearX } from '../../../../shared/domain/worldGrid';
import type { WritingBand, YearScale } from '../../../../shared/domain/worldGrid';
import './yearAxis.css';

/**
 * DS-11: what the year axis of World events, Backstory and the desk's world
 * events strip share in code. The layout itself stays in `worldGrid.ts` and
 * `gridShared.tsx`; this is the axis's own geometry: the decade lines, the
 * story line and the writing band, and when the story line may slide.
 */

/** The x of each decade line: the left edge of every tenth year inside the axis, past its first. */
export function decadeLines(s: YearScale): { year: number; x: number }[] {
  const out: { year: number; x: number }[] = [];
  for (let y = Math.floor(s.from / 10) * 10 + 10; y <= s.to; y += 10) {
    out.push({ year: y, x: yearX(s, y) });
  }
  return out;
}

/** The story line's x (the middle of its year's column), or null when the year is off the axis. */
export function storyLineX(s: YearScale, storyYear: number): number | null {
  return storyYear >= s.from && storyYear <= s.to ? yearMid(s, storyYear) : null;
}

/** The writing band's extent on the axis: the chapter being written's year, or its range. */
export function writingExtent(
  s: YearScale,
  band: WritingBand | null,
): { x: number; width: number } | null {
  return band ? spanExtent(s, band.from, band.to) : null;
}

/**
 * The story line slides when the year changes (320ms, the imprint's settle) and never when the
 * axis itself changes (a zoom, a wider span, a resize): then the whole grid redraws at once and
 * the line must land with it. True from a year change on the same scale until the scale changes.
 */
export function useAxisSlide(s: YearScale, storyYear: number): boolean {
  const key = `${s.from}:${s.to}:${s.ppy}`;
  const [seen, setSeen] = useState({ key, year: storyYear, slide: false });
  const slide = seen.key !== key ? false : seen.year !== storyYear ? true : seen.slide;
  if (seen.key !== key || seen.year !== storyYear) setSeen({ key, year: storyYear, slide });
  return slide;
}
