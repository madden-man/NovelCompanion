/**
 * A59 DS-6: the pure part of the desk's year dial. A drag sideways moves the
 * year one for every six pixels; Left and Right step it by one, with Shift by
 * ten; a wheel notch moves it by one. Every step stays inside the bounds the
 * dial was given (the bible's years, `useYearBounds`).
 */

/** Pixels of sideways drag for one year. */
export const PX_PER_YEAR = 6;

/** Pixels of wheel travel that count as one notch when a device sends smaller deltas. */
export const WHEEL_NOTCH_PX = 40;

export interface YearBounds {
  min: number;
  max: number;
}

/** Keep a year inside the bounds. */
export function clampYear(year: number, bounds: YearBounds): number {
  return Math.min(bounds.max, Math.max(bounds.min, year));
}

/** The year a drag of `dx` pixels from `startYear` reaches: right is later, left is earlier. */
export function yearFromDrag(startYear: number, dx: number): number {
  const by = Math.trunc(dx / PX_PER_YEAR);
  return by === 0 ? startYear : startYear + by;
}

/**
 * The year a key moves the dial to, or null when the key is not a step.
 * Right and Up are one later, Left and Down one earlier; Shift makes it ten.
 */
export function stepYear(
  year: number,
  key: string,
  shift: boolean,
  bounds: YearBounds,
): number | null {
  const sign =
    key === 'ArrowRight' || key === 'ArrowUp'
      ? 1
      : key === 'ArrowLeft' || key === 'ArrowDown'
        ? -1
        : 0;
  if (sign === 0) return null;
  return clampYear(year + sign * (shift ? 10 : 1), bounds);
}

/**
 * Wheel travel to whole notches. `carry` is the travel not yet spent; the
 * result is the steps to take (positive is later) and the travel left over.
 * Scrolling up or right is later. A line or page delta is one notch per event.
 */
export function wheelSteps(
  carry: number,
  e: { deltaX: number; deltaY: number; deltaMode: number },
): { steps: number; carry: number } {
  const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : -e.deltaY;
  if (d === 0) return { steps: 0, carry };
  if (e.deltaMode !== 0 || Math.abs(d) >= WHEEL_NOTCH_PX) return { steps: Math.sign(d), carry: 0 };
  const total = carry + d;
  if (Math.abs(total) < WHEEL_NOTCH_PX) return { steps: 0, carry: total };
  return { steps: Math.sign(total), carry: 0 };
}
