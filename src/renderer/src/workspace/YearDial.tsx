import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { useEntries } from './data';
import { typedNumber } from './editable/model';
import { useStoryTime } from './storyTime';
import { useYearView } from './timeline/common';
import { useStrandOptions } from './timeline/StoryTimeDialog';
import { clampYear, stepYear, wheelSteps, yearFromDrag } from './yearSteps';
import type { YearBounds } from './yearSteps';
import './yearDial.css';

export { stepYear, yearFromDrag } from './yearSteps';

/** Sideways travel before a press on the year counts as a drag and not a click. */
const DRAG_SLOP_PX = 3;

interface Drag {
  pointerId: number;
  x: number;
  year: number;
  bounds: YearBounds;
  moved: boolean;
  last: number;
}

/**
 * A59 DS-6: the desk's year dial in the top bar, in place of the story year
 * slider, the year box and the era button. The year is set large in the time
 * colour with STORY TIME upright beside it and the era as the button that
 * opens the year (KB-2). The year is a spinbutton: drag it sideways (six
 * pixels a year), turn the wheel over it, or press Left and Right (Shift for
 * ten); a click or Enter opens it in place for a typed year, which commits on
 * Enter or blur and never per keystroke, and Escape puts back. Every change
 * goes through `useStoryTime().setYear`, so ages, the grids and the desk
 * follow. A committed change settles the year with the imprint's ease
 * (`--settle`); nothing moves during a drag.
 */
export function YearDial() {
  const story = useStoryTime();
  const time = story.time ?? { year: story.year };
  const view = useYearView(time);
  const bounds = useYearBounds();
  const [draft, setDraft] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [settle, setSettle] = useState(0);
  const [shownYear, setShownYear] = useState(time.year);
  const input = useRef<HTMLInputElement>(null);
  const dial = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const openedBy = useRef<'select' | 'typed'>('select');
  const live = useRef({ year: time.year, bounds, setYear: story.setYear, open: false });
  const open = draft !== null;

  // A change from anywhere (a key, the wheel, a typed year, a Writing pick, an age) settles the year.
  if (shownYear !== time.year) {
    setShownYear(time.year);
    if (!dragging) setSettle((n) => n + 1);
  }

  useEffect(() => {
    live.current = { year: time.year, bounds, setYear: story.setYear, open };
  });

  // Opening selects the year to type over; opened by a typed digit, the caret sits after it.
  useLayoutEffect(() => {
    const el = input.current;
    if (!open || !el) return;
    if (openedBy.current === 'select') el.select();
    else el.setSelectionRange(el.value.length, el.value.length);
  }, [open]);

  // The wheel moves the year by one a notch; React's wheel listener is passive, so it is bound here.
  useEffect(() => {
    const el = dial.current;
    if (!el) return;
    let carry = 0;
    const onWheel = (e: WheelEvent) => {
      if (live.current.open) return;
      e.preventDefault();
      const r = wheelSteps(carry, e);
      carry = r.carry;
      if (r.steps === 0) return;
      const { year, bounds: b, setYear } = live.current;
      const next = clampYear(year + r.steps, b);
      if (next !== year) setYear(next);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const openTyped = (text: string, by: 'select' | 'typed') => {
    openedBy.current = by;
    setDraft(text);
  };

  // The typed year commits on Enter or blur, never per keystroke (2045 must not set 2, 20, 204).
  const commit = () => {
    const t = draft;
    setDraft(null);
    if (t !== null && /^-?\d{1,5}$/.test(t.trim()) && Number(t) !== time.year) {
      story.setYear(Number(t));
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (open) {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setDraft(null);
      }
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      openTyped(String(time.year), 'select');
      return;
    }
    const next = stepYear(time.year, e.key, e.shiftKey, bounds);
    if (next !== null) {
      e.preventDefault();
      if (next !== time.year) story.setYear(next);
      return;
    }
    // A digit typed on the dial opens it with that digit, so a year can be typed straight in.
    if (/^[0-9-]$/.test(e.key)) {
      e.preventDefault();
      openTyped(e.key, 'typed');
    }
  };

  const onPointerDown = (e: PointerEvent<HTMLInputElement>) => {
    if (open || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      pointerId: e.pointerId,
      x: e.clientX,
      year: time.year,
      bounds,
      moved: false,
      last: time.year,
    };
  };
  const onPointerMove = (e: PointerEvent<HTMLInputElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.x;
    if (!d.moved) {
      if (Math.abs(dx) < DRAG_SLOP_PX) return;
      d.moved = true;
      setDragging(true);
    }
    const next = clampYear(yearFromDrag(d.year, dx), d.bounds);
    if (next !== d.last) {
      d.last = next;
      story.setYear(next);
    }
  };
  const endDrag = (e: PointerEvent<HTMLInputElement>, cancelled: boolean) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (d.moved) {
      setDragging(false);
      if (d.last !== d.year) setSettle((n) => n + 1);
    } else if (!cancelled) {
      e.currentTarget.focus();
      openTyped(String(time.year), 'select');
    }
  };

  const settleName = settle === 0 ? undefined : settle % 2 ? 'a' : 'b';

  return (
    <div className="dial" ref={dial} data-testid="year-dial-desk">
      <span className="eyebrow dial-eyebrow">Story time</span>
      <input
        ref={input}
        className={`display-xl num dial-year${open ? ' open' : ''}`}
        role="spinbutton"
        aria-label="Story year"
        aria-valuenow={time.year}
        aria-valuemin={bounds.min}
        aria-valuemax={bounds.max}
        aria-readonly={false}
        readOnly={!open}
        inputMode="numeric"
        autoComplete="off"
        spellCheck={false}
        maxLength={6}
        value={draft ?? String(time.year)}
        data-settle={settleName}
        data-dragging={dragging || undefined}
        onChange={(e) => {
          const v = typedNumber('year', e.target.value);
          if (v === null) return;
          if (!open) openedBy.current = 'typed';
          setDraft(v);
        }}
        onBlur={() => {
          if (open) commit();
        }}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endDrag(e, false)}
        onPointerCancel={(e) => endDrag(e, true)}
        data-testid="top-year"
      />
      <button
        type="button"
        className="body-strong dial-era"
        onClick={story.openDialog}
        aria-label={view?.era ? `Open the year, ${view.era.name}` : 'Open the year'}
        aria-keyshortcuts="Meta+T"
        data-testid="top-open-year"
      >
        {view?.era?.name ?? 'Open the year'}
      </button>
    </div>
  );
}

/** The dial's range: every birth, death and strand year, and the year shown. */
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
