/**
 * EX-1, EX-9 (DS-6): a number that changes with the dial counts to its new
 * value over 320 ms, and switches at once under `prefers-reduced-motion`.
 * The count as plain functions over a frame clock, with no React or DOM
 * import (ARCHITECTURE rule 1); the renderer's `useCountingNumber` wires it
 * to React and `requestAnimationFrame`, and unit tests drive it with a fake
 * clock.
 */

/** The ease of every count: fast at first, settling on the value. */
export function easeOut(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return 1 - (1 - c) ** 3;
}

/** The integer shown `elapsed` ms into a count from `from` to `to` over `ms`. */
export function countAt(from: number, to: number, elapsed: number, ms: number): number {
  if (ms <= 0 || elapsed >= ms) return to;
  return Math.round(from + (to - from) * easeOut(elapsed / ms));
}

export interface FrameClock {
  request(cb: (now: number) => void): number;
  cancel(id: number): void;
}

export interface CountOptions {
  from: number | null;
  to: number | null;
  ms: number;
  /** True under `prefers-reduced-motion: reduce`: the value switches at once. */
  reduced: boolean;
  onValue: (value: number | null) => void;
  clock: FrameClock;
}

/**
 * True when the person asked for less motion: pass the answer itself, or a
 * `matchMedia`-like function to ask (a missing one means no preference).
 */
export function reducedMotion(
  ask: boolean | ((query: string) => { matches: boolean }) | undefined,
): boolean {
  if (typeof ask === 'boolean') return ask;
  return ask?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/**
 * Runs one count and returns the function that stops it. It jumps at once
 * (one `onValue`, no frames) when motion is reduced, when either end is
 * null, or when nothing changes.
 */
export function startCount(o: CountOptions): () => void {
  if (o.reduced || o.from === null || o.to === null || o.from === o.to || o.ms <= 0) {
    o.onValue(o.to);
    return () => undefined;
  }
  const from = o.from;
  const to = o.to;
  let start: number | null = null;
  let id = 0;
  let stopped = false;
  const frame = (now: number) => {
    if (stopped) return;
    if (start === null) start = now;
    const v = countAt(from, to, now - start, o.ms);
    o.onValue(v);
    if (now - start < o.ms) id = o.clock.request(frame);
  };
  id = o.clock.request(frame);
  return () => {
    stopped = true;
    o.clock.cancel(id);
  };
}
