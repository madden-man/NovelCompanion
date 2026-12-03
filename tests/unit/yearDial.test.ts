import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  PX_PER_YEAR,
  clampYear,
  stepYear,
  wheelSteps,
  yearFromDrag,
} from '../../src/renderer/src/workspace/yearSteps';

/** A59 DS-6: the pure part of the desk's year dial. */
const bounds = { min: 1940, max: 2080 };

describe('A59 DS-6 the year dial', () => {
  test('DS-6 a drag sideways moves the year one for every six pixels, right later and left earlier', () => {
    expect(PX_PER_YEAR).toBe(6);
    expect(yearFromDrag(2045, 0)).toBe(2045);
    expect(yearFromDrag(2045, 5)).toBe(2045);
    expect(yearFromDrag(2045, 6)).toBe(2046);
    expect(yearFromDrag(2045, 11)).toBe(2046);
    expect(yearFromDrag(2045, 60)).toBe(2055);
    expect(yearFromDrag(2045, -5)).toBe(2045);
    expect(yearFromDrag(2045, -6)).toBe(2044);
    expect(yearFromDrag(2045, -61)).toBe(2035);
    expect(Object.is(yearFromDrag(0, -3), 0)).toBe(true);
  });

  test('DS-6 Left and Right step the year by one, Shift by ten, inside the bounds', () => {
    expect(stepYear(2045, 'ArrowRight', false, bounds)).toBe(2046);
    expect(stepYear(2045, 'ArrowLeft', false, bounds)).toBe(2044);
    expect(stepYear(2045, 'ArrowRight', true, bounds)).toBe(2055);
    expect(stepYear(2045, 'ArrowLeft', true, bounds)).toBe(2035);
    expect(stepYear(2045, 'ArrowUp', false, bounds)).toBe(2046);
    expect(stepYear(2045, 'ArrowDown', true, bounds)).toBe(2035);
    expect(stepYear(2075, 'ArrowRight', true, bounds)).toBe(2080);
    expect(stepYear(1940, 'ArrowLeft', false, bounds)).toBe(1940);
    expect(stepYear(2045, 'Enter', false, bounds)).toBeNull();
    expect(stepYear(2045, '4', false, bounds)).toBeNull();
  });

  test('DS-6 a year is kept inside the bounds', () => {
    expect(clampYear(1900, bounds)).toBe(1940);
    expect(clampYear(2100, bounds)).toBe(2080);
    expect(clampYear(2000, bounds)).toBe(2000);
  });

  test('DS-6 the wheel moves the year by one a notch; up or right is later; small deltas add up to a notch', () => {
    expect(wheelSteps(0, { deltaX: 0, deltaY: -100, deltaMode: 0 })).toEqual({
      steps: 1,
      carry: 0,
    });
    expect(wheelSteps(0, { deltaX: 0, deltaY: 100, deltaMode: 0 })).toEqual({
      steps: -1,
      carry: 0,
    });
    expect(wheelSteps(0, { deltaX: 120, deltaY: 4, deltaMode: 0 })).toEqual({ steps: 1, carry: 0 });
    expect(wheelSteps(0, { deltaX: 0, deltaY: 3, deltaMode: 1 })).toEqual({ steps: -1, carry: 0 });
    expect(wheelSteps(5, { deltaX: 0, deltaY: 0, deltaMode: 0 })).toEqual({ steps: 0, carry: 5 });
    let carry = 0;
    let steps = 0;
    for (let i = 0; i < 10; i++) {
      const r = wheelSteps(carry, { deltaX: 0, deltaY: -10, deltaMode: 0 });
      carry = r.carry;
      steps += r.steps;
    }
    expect(steps).toBe(2);
  });

  test('DS-6 the settle eases per imprint: saga eases out, fantasy overshoots, poetry is linear', () => {
    const css = readFileSync(
      join(__dirname, '../../src/renderer/src/workspace/yearDial.css'),
      'utf8',
    );
    // The ease sits beside the imprint tokens in theme.css, a rule of its own per imprint.
    const theme = readFileSync(join(__dirname, '../../src/renderer/src/theme.css'), 'utf8');
    const eases = new Map(
      [...theme.matchAll(/(:root[^{]*?)\s*\{\s*--settle:\s*([^;]+);\s*\}/g)].map((m) => [
        m[1]!.trim(),
        m[2]!.trim(),
      ]),
    );
    const settle = (selector: string) => eases.get(selector);
    expect(settle(':root')).toBe('cubic-bezier(0.2, 0.7, 0.2, 1)');
    expect(settle(":root[data-imprint='fantasy']")).toBe('cubic-bezier(0.3, 1.4, 0.5, 1)');
    expect(settle(":root[data-imprint='poetry']")).toBe('linear');
    expect(css).toMatch(/animation: dial-settle-a 320ms var\(--settle\)/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*animation: none/);
  });
});
