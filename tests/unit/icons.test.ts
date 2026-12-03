import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { ICON_PATHS } from '../../src/renderer/src/iconPaths';
import { RAIL_SCREENS } from '../../src/shared/imprints';
import { readMark } from '../../scripts/app-icon';

const ROOT = join(import.meta.dirname, '../..');
const bytes = (path: string) => readFileSync(join(ROOT, path));

/** SVG path data, roughly: a move first, then only commands, numbers, signs, dots, commas and spaces. */
const PATH_DATA = /^M[\d.\s,-]+[MmLlHhVvCcSsQqTtAaZz\d.\s,-]*$/;

describe('EX-6 the icons and the mark', () => {
  test('EX-6 every rail screen has a line icon in the one table', () => {
    for (const screen of RAIL_SCREENS) {
      expect(ICON_PATHS[screen], screen).toBeTruthy();
    }
  });

  test('EX-6 the phone names stay in the table', () => {
    for (const name of [
      'people',
      'outline',
      'world',
      'search',
      'plus',
      'undo',
      'redo',
      'back',
      'down',
      'more',
    ] as const) {
      expect(ICON_PATHS[name], name).toBeTruthy();
    }
  });

  test('EX-6 every path parses as SVG path data on the 24 unit grid', () => {
    for (const [name, d] of Object.entries(ICON_PATHS) as [string, string][]) {
      expect(d, name).toMatch(PATH_DATA);
      const numbers = d.match(/-?\d*\.?\d+/g)!.map(Number);
      for (const n of numbers) expect(Math.abs(n), name).toBeLessThanOrEqual(24);
    }
  });

  test('EX-6 the Lucide notice is bundled', () => {
    const notice = bytes('LICENSES/lucide.txt').toString('utf8');
    expect(notice).toContain('ISC License');
    expect(notice).toMatch(/Lucide\s+Contributors/);
    expect(notice).not.toMatch(/\u2014/);
  });

  test('EX-6 the mark is one SVG with a page and a notched ribbon in literal colours, no currentColor', () => {
    const svg = bytes('src/renderer/src/mark.svg').toString('utf8');
    expect(svg).not.toContain('currentColor');
    const mark = readMark(svg);
    expect(mark.size).toBe(24);
    const [page, ribbon] = mark.shapes;
    // Saga light surface and line, then time.
    expect(page).toMatchObject({
      kind: 'rect',
      fill: [0xfc, 0xf9, 0xf3],
      stroke: [0xd3, 0xca, 0xb9],
    });
    expect(ribbon).toMatchObject({ kind: 'polygon', fill: [0xc0, 0x57, 0x1a] });
    // The notched foot: two 45 degree cuts meeting above the ribbon's bottom corners.
    const pts = ribbon?.kind === 'polygon' ? ribbon.points : [];
    expect(pts).toHaveLength(5);
    const [, , right, notch, left] = pts as [number, number][];
    expect(notch![1]).toBeLessThan(right![1]);
    expect(Math.abs(right![0] - notch![0])).toBe(Math.abs(right![1] - notch![1]));
    expect(Math.abs(left![0] - notch![0])).toBe(Math.abs(left![1] - notch![1]));
  });

  test('EX-6 the Mac icon is an icns file and the builder uses it', () => {
    expect(existsSync(join(ROOT, 'build/icon.icns'))).toBe(true);
    expect(bytes('build/icon.icns').subarray(0, 4).toString('latin1')).toBe('icns');
    expect(bytes('electron-builder.yml').toString('utf8')).toMatch(
      /\nmac:\n(?: {2}.*\n)* {2}icon: build\/icon\.icns\n/,
    );
  });

  test('EX-6 PH-24 the phone icons are PNGs at their sizes', () => {
    for (const [name, size] of [
      ['apple-touch-icon.png', 180],
      ['icon-192.png', 192],
      ['icon-512.png', 512],
    ] as const) {
      const png = bytes(`src/web/public/icons/${name}`);
      expect([...png.subarray(0, 8)], name).toEqual([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ]);
      expect(png.readUInt32BE(16), name).toBe(size);
      expect(png.readUInt32BE(20), name).toBe(size);
    }
  });
});
