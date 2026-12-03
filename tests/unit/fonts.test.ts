import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

/**
 * A59 DS-2: the faces ship with the app. Every `@font-face` in theme.css
 * names a woff2 under src/renderer/src/fonts, every url carries `?no-inline`
 * (a data: url breaks `font-src 'self'`), and each family stack of
 * tokens.json starts with a bundled face, except the CJK stack, which falls
 * back to the system's Chinese faces.
 */

const ROOT = join(import.meta.dirname, '../..');
const FONTS = join(ROOT, 'src/renderer/src/fonts');
const CSS = readFileSync(join(ROOT, 'src/renderer/src/theme.css'), 'utf8');
const TOKENS = JSON.parse(readFileSync(join(ROOT, 'docs/design/tokens.json'), 'utf8')) as {
  type: { families: Record<string, string> };
};

interface Face {
  family: string;
  file: string;
  format: string;
  weight: string;
  style: string;
  display: string;
}

/** Every `@font-face` block of the stylesheet. */
const faces: Face[] = [...CSS.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => {
  const get = (p: string) => new RegExp(`${p}\\s*:\\s*([^;]+);`).exec(m[1]!)?.[1]?.trim() ?? '';
  const src = /url\(\s*['"]?([^'")?]+)(?:\?[^'")]*)?['"]?\s*\)\s*format\(\s*['"]?(\w+)/.exec(
    get('src'),
  );
  return {
    family: get('font-family').replace(/^['"]|['"]$/g, ''),
    file: src?.[1] ?? '',
    format: src?.[2] ?? '',
    weight: get('font-weight'),
    style: get('font-style'),
    display: get('font-display'),
  };
});

/** The first family of a stack, unquoted. */
const first = (stack: string) =>
  stack
    .split(',')[0]!
    .trim()
    .replace(/^['"]|['"]$/g, '');

describe('A59 DS-2 the bundled faces', () => {
  test('DS-2 theme.css declares the five families of the design standard', () => {
    expect(faces.map((f) => f.family).sort()).toEqual(
      ['Grenze', 'Instrument Serif', 'Source Code Pro', 'Source Sans 3', 'Young Serif'].sort(),
    );
  });

  test('DS-2 each file a face names exists under src/renderer/src/fonts, and every woff2 there has a face', () => {
    for (const f of faces) {
      expect(f.file, f.family).toMatch(/^\.\/fonts\/[\w-]+\.woff2$/);
      expect(existsSync(join(FONTS, f.file.slice('./fonts/'.length))), f.file).toBe(true);
      expect(f.format, f.family).toBe('woff2');
      expect(f.display, f.family).toBe('swap');
      expect(f.style, f.family).toBe('normal');
    }
    const named = new Set(faces.map((f) => f.file.slice('./fonts/'.length)));
    expect(
      readdirSync(FONTS)
        .filter((n) => n.endsWith('.woff2'))
        .sort(),
    ).toEqual([...named].sort());
  });

  test('DS-2 every url( in theme.css ends in ?no-inline', () => {
    const urls = [...CSS.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)].map((m) => m[1]!);
    expect(urls.length).toBe(faces.length);
    for (const u of urls) expect(u, u).toMatch(/\?no-inline$/);
  });

  test('DS-2 each family stack of tokens.json starts with a bundled face, the CJK stack with the system', () => {
    const declared = new Set(faces.map((f) => f.family));
    for (const [name, stack] of Object.entries(TOKENS.type.families)) {
      expect(declared.has(first(stack)), `${name}: ${first(stack)}`).toBe(name !== 'cjk');
    }
  });

  test('DS-2 Grenze is one variable face for 400 to 600; the other display faces are 400 only', () => {
    const weight = (family: string) => faces.find((f) => f.family === family)?.weight;
    expect(weight('Grenze')).toBe('400 600');
    expect(weight('Young Serif')).toBe('400');
    expect(weight('Instrument Serif')).toBe('400');
    expect(weight('Source Sans 3')).toBe('200 900');
  });

  test('DS-2 each bundled family has its OFL text in LICENSES', () => {
    const licences = readdirSync(join(FONTS, 'LICENSES'));
    for (const f of faces) {
      const base = f.file.slice('./fonts/'.length).replace(/\.woff2$/, '');
      expect(licences, base).toContain(`${base}-OFL.txt`);
      const text = readFileSync(join(FONTS, 'LICENSES', `${base}-OFL.txt`), 'utf8');
      expect(text).toMatch(/^(Copyright|©)/);
      expect(text).toContain('SIL OPEN FONT LICENSE Version 1.1');
    }
  });
});
