import { useEffect, useRef, useState } from 'react';
import { reducedMotion, startCount } from '../../../shared/domain/counting';
import type { FrameClock } from '../../../shared/domain/counting';

/**
 * EX-1, EX-9 (DS-6): the hook over the pure count in
 * `src/shared/domain/counting.ts`, on the browser's frame clock.
 */

const browserClock: FrameClock = {
  request: (cb) => requestAnimationFrame(cb),
  cancel: (id) => cancelAnimationFrame(id),
};

/** True when the person asked for less motion. */
export function prefersReducedMotion(): boolean {
  return reducedMotion(typeof matchMedia === 'function' ? matchMedia : undefined);
}

/**
 * The integer to show for a value that counts: it eases from the last value
 * shown to the new one over `ms`, and jumps when motion is reduced or when
 * either value is null.
 */
export function useCountingNumber(value: number | null, ms = 320): number | null {
  const [shown, setShown] = useState<number | null>(value);
  const last = useRef<number | null>(value);
  useEffect(
    () =>
      startCount({
        from: last.current,
        to: value,
        ms,
        reduced: prefersReducedMotion(),
        clock: browserClock,
        onValue: (v) => {
          last.current = v;
          setShown(v);
        },
      }),
    [value, ms],
  );
  return value === null ? null : (shown ?? value);
}
