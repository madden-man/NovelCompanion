import { describe, expect, test } from 'vitest';
import { chipAge } from '../../src/shared/domain/bookmark';
import { stateIn } from '../../src/shared/domain/timeline';
import { countAt, reducedMotion, startCount } from '../../src/shared/domain/counting';
import type { FrameClock } from '../../src/shared/domain/counting';

/** A frame clock the test advances by hand, as `requestAnimationFrame` would. */
function fakeClock() {
  let next = 1;
  const waiting = new Map<number, (now: number) => void>();
  const clock: FrameClock = {
    request(cb) {
      const id = next++;
      waiting.set(id, cb);
      return id;
    },
    cancel(id) {
      waiting.delete(id);
    },
  };
  /** Run the frames that are waiting, at time `now`. */
  const tick = (now: number) => {
    const due = [...waiting.values()];
    waiting.clear();
    for (const cb of due) cb(now);
  };
  return { clock, tick, pending: () => waiting.size };
}

// The fixture's Margaret Hale (H1, 1958 to 2041) and The Archivist (U1, no birth year), as LifeState.

describe('EX-1 chipAge', () => {
  test('EX-1 chipAge words the states stateIn builds for the fixture Margaret Hale and The Archivist', () => {
    const h1 = { _id: 'H1', birth: { year: 1958 }, death: { year: 2041 } };
    const u1 = { _id: 'U1', birth: { unknown: true as const }, death: null };
    expect(chipAge(stateIn(h1, 2040))).toEqual({ text: '82', warn: false });
    expect(chipAge(stateIn(h1, 1950))).toEqual({ text: 'born 1958', warn: false });
    expect(chipAge(stateIn(h1, 2050))).toEqual({ text: 'died 2041', warn: false });
    expect(chipAge(stateIn(u1, 2040))).toEqual({ text: 'age unknown', warn: true });
  });

  test('EX-1 chipAge gives the number while alive', () => {
    expect(chipAge({ state: 'alive', age: 82, dyingThisYear: false })).toEqual({
      text: '82',
      warn: false,
    });
    // TL-4: alive in the year of death.
    expect(chipAge({ state: 'alive', age: 83, dyingThisYear: true })).toEqual({
      text: '83',
      warn: false,
    });
  });

  test('EX-1 chipAge says born and the birth year before birth', () => {
    expect(chipAge({ state: 'unborn', birthYear: 1958 })).toEqual({
      text: 'born 1958',
      warn: false,
    });
  });

  test('EX-1 chipAge says died and the death year after death', () => {
    expect(chipAge({ state: 'dead', deathYear: 2041 })).toEqual({ text: 'died 2041', warn: false });
  });

  test('EX-1 chipAge says age unknown with a warning when there is no birth year', () => {
    expect(chipAge({ state: 'unknown' })).toEqual({ text: 'age unknown', warn: true });
    expect(chipAge({ state: 'unknown' })).toEqual({ text: 'age unknown', warn: true });
  });
});

describe('EX-9 the counting number', () => {
  test('EX-9 reducedMotion reads the answer or asks the media query', () => {
    expect(reducedMotion(true)).toBe(true);
    expect(reducedMotion(false)).toBe(false);
    expect(reducedMotion(undefined)).toBe(false);
    expect(reducedMotion((q) => ({ matches: q === '(prefers-reduced-motion: reduce)' }))).toBe(
      true,
    );
    expect(reducedMotion(() => ({ matches: false }))).toBe(false);
  });

  test('EX-9 countAt starts at the old value, ends on the new one, and only moves forward', () => {
    expect(countAt(14, 44, 0, 320)).toBe(14);
    expect(countAt(14, 44, 320, 320)).toBe(44);
    expect(countAt(14, 44, 1000, 320)).toBe(44);
    let was = 14;
    for (let t = 0; t <= 320; t += 16) {
      const v = countAt(14, 44, t, 320);
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(was);
      was = v;
    }
    // Counting down works the same way.
    expect(countAt(60, 15, 160, 320)).toBeLessThan(60);
    expect(countAt(60, 15, 160, 320)).toBeGreaterThan(15);
  });

  test('EX-9 a count runs on animation frames over 320 ms and ends on the new value', () => {
    const { clock, tick, pending } = fakeClock();
    const seen: (number | null)[] = [];
    startCount({ from: 14, to: 44, ms: 320, reduced: false, clock, onValue: (v) => seen.push(v) });
    expect(seen).toEqual([]);
    for (let now = 1000; pending() > 0; now += 16) tick(now);
    expect(seen.at(-1)).toBe(44);
    expect(seen[0]).toBe(14);
    expect(new Set(seen).size).toBeGreaterThan(5);
    // 320 ms at 16 ms a frame, plus the first frame at 0.
    expect(seen.length).toBe(21);
  });

  test('EX-9 under reduced motion the value jumps at once, with no frames', () => {
    const { clock, pending } = fakeClock();
    const seen: (number | null)[] = [];
    startCount({ from: 14, to: 44, ms: 320, reduced: true, clock, onValue: (v) => seen.push(v) });
    expect(seen).toEqual([44]);
    expect(pending()).toBe(0);
  });

  test('EX-9 a count jumps when either value is null, and stops when cancelled', () => {
    const { clock, tick, pending } = fakeClock();
    const seen: (number | null)[] = [];
    const push = (v: number | null) => seen.push(v);
    startCount({ from: null, to: 30, ms: 320, reduced: false, clock, onValue: push });
    startCount({ from: 30, to: null, ms: 320, reduced: false, clock, onValue: push });
    expect(seen).toEqual([30, null]);
    expect(pending()).toBe(0);
    const stop = startCount({ from: 0, to: 100, ms: 320, reduced: false, clock, onValue: push });
    tick(0);
    tick(100);
    stop();
    expect(pending()).toBe(0);
    expect(seen.at(-1)).toBeLessThan(100);
  });
});
