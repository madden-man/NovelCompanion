import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { contrastRatio } from '../../src/shared/domain/colour';
import { parseCss } from '../helpers/contrast';
import type { Rule } from '../helpers/contrast';

/**
 * A59 DS-1, DS-15: theme.css holds the six themes of docs/design/tokens.json
 * exactly, in the artifact shape, the contrast pairs hold in every theme, no
 * stylesheet holds a literal colour, and the type scale ships as classes.
 */

type PerTheme = Record<string, string>;
interface Style {
  name: string;
  family?: string;
  fontSize: string;
  lineHeight: string;
  fontWeight: number;
  letterSpacing?: string;
}
interface Tokens {
  color: { themes: { id: string }[]; tokens: { name: string; value: string | PerTheme }[] };
  type: { families: Record<string, string>; groups: { family: string; styles: Style[] }[] };
  spacing: { tokens: { name: string; value: string }[] };
  radius: { tokens: { name: string; value: string }[] };
  shadow: { tokens: { name: string; value: PerTheme }[] };
}

const ROOT = join(import.meta.dirname, '../..');
const TOKENS = JSON.parse(readFileSync(join(ROOT, 'docs/design/tokens.json'), 'utf8')) as Tokens;
const THEME_FILE = join(ROOT, 'src/renderer/src/theme.css');
const THEME_CSS = readFileSync(THEME_FILE, 'utf8');
const RULES = parseCss(THEME_CSS, THEME_FILE);

const IMPRINTS = ['saga', 'fantasy', 'poetry'] as const;
/** The names stylesheets used before A59, gone since every stylesheet took the new ones. */
const OLD_NAMES = [
  '--fg',
  '--fg-2',
  '--fg-3',
  '--border',
  '--border-strong',
  '--accent-ink',
  '--chart-surface',
  '--grid',
  '--axis',
  '--muted-axis',
  '--radius',
  '--shadow',
];
const THEMES = TOKENS.color.themes.map((t) => t.id);
const COLOURS = TOKENS.color.tokens.filter(
  (t): t is { name: string; value: PerTheme } => typeof t.value !== 'string',
);
const ALIASES = TOKENS.color.tokens.filter(
  (t): t is { name: string; value: string } => typeof t.value === 'string',
);

const imp = (i: string) => (i === 'saga' ? '' : `[data-imprint='${i}']`);
const MEDIA_DARK = /prefers-color-scheme:\s*dark/;

/** The declarations of the rules with this selector at this level, later ones winning. */
function block(selector: string, media: boolean): Map<string, string> {
  const found = RULES.filter(
    (r: Rule) => r.selector === selector && (media ? MEDIA_DARK.test(r.at) : r.at === ''),
  );
  expect(found.length, `${selector}${media ? ' under the dark preference' : ''}`).toBeGreaterThan(
    0,
  );
  return new Map(found.flatMap((r) => [...r.decls]));
}

/** Every selector that declares a theme, with the theme it declares (DS-1, the artifact shape). */
const SELECTORS: { theme: string; selector: string; media: boolean }[] = IMPRINTS.flatMap((i) => [
  { theme: `${i}-light`, selector: `:root${imp(i)}`, media: false },
  { theme: `${i}-dark`, selector: `:root:not([data-theme='light'])${imp(i)}`, media: true },
  { theme: `${i}-dark`, selector: `:root[data-theme='dark']${imp(i)}`, media: false },
]);

/** The resolved colour tokens of one theme, as tokens.json gives them. */
function palette(theme: string): Record<string, string> {
  return Object.fromEntries(COLOURS.map((t) => [t.name, t.value[theme]!.toLowerCase()]));
}

describe('A59 DS-1 the six themes of tokens.json in theme.css', () => {
  test('DS-1 tokens.json names the six themes, three imprints light and dark', () => {
    expect(THEMES.sort()).toEqual(IMPRINTS.flatMap((i) => [`${i}-dark`, `${i}-light`]).sort());
  });

  for (const { theme, selector, media } of SELECTORS) {
    test(`DS-1 every colour and shadow token of ${theme} is declared with its value on ${selector}${media ? ' under the dark preference' : ''}`, () => {
      const decls = block(selector, media);
      for (const t of COLOURS) {
        expect(decls.get(`--${t.name}`)?.toLowerCase(), `--${t.name}`).toBe(
          t.value[theme]!.toLowerCase(),
        );
      }
      for (const t of TOKENS.shadow.tokens) {
        expect(decls.get(`--${t.name}`)?.toLowerCase(), `--${t.name}`).toBe(
          t.value[theme]!.toLowerCase(),
        );
      }
      if (theme.endsWith('-dark') && theme.startsWith('saga')) {
        expect(decls.get('color-scheme')).toBe('dark');
      }
    });
  }

  test('DS-1 the explicit dark blocks set color-scheme dark; bare :root sets light', () => {
    for (const i of IMPRINTS) {
      expect(block(`:root[data-theme='dark']${imp(i)}`, false).get('color-scheme')).toBe('dark');
    }
    expect(block(":root:not([data-theme='light'])", true).get('color-scheme')).toBe('dark');
    expect(block(':root', false).get('color-scheme')).toBe('light');
  });

  test('DS-1 the aliases of tokens.json are var() of their target on :root', () => {
    const root = block(':root', false);
    for (const a of ALIASES) {
      expect(root.get(`--${a.name}`), a.name).toBe(`var(--${a.value.replace(/[{}]/g, '')})`);
    }
  });

  test('DS-1 spacing, radius and the families are declared on :root, the display face per imprint', () => {
    const root = block(':root', false);
    for (const t of [...TOKENS.spacing.tokens, ...TOKENS.radius.tokens]) {
      expect(root.get(`--${t.name}`), t.name).toBe(t.value);
    }
    const quotes = (v: string | undefined) => v?.replace(/'/g, '"');
    for (const [name, stack] of Object.entries(TOKENS.type.families)) {
      expect(quotes(root.get(`--font-${name}`)), name).toBe(stack);
    }
    expect(root.get('--font-display')).toBe('var(--font-display-saga)');
    for (const i of IMPRINTS.slice(1)) {
      expect(block(`:root${imp(i)}`, false).get('--font-display')).toBe(`var(--font-display-${i})`);
    }
  });

  test('DS-1 the old names are gone from theme.css; the status, series and kind names stay', () => {
    for (const name of OLD_NAMES) {
      expect(
        RULES.filter((r) => r.decls.has(name)).map((r) => r.selector),
        name,
      ).toEqual([]);
    }
    const root = block(':root', false);
    for (const n of ['good', 'critical-ink', 'series-1', 'kind-move', 'canon', 'planned', 'idea'])
      expect(root.has(`--${n}`), n).toBe(true);
  });

  test('DS-1 no stylesheet or .tsx under src/renderer/src names an old token', () => {
    const old = new RegExp(`(${OLD_NAMES.join('|')})(?![\\w-])`);
    const found: string[] = [];
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((n) => {
        const p = join(dir, n);
        return statSync(p).isDirectory() ? walk(p) : /\.(css|tsx)$/.test(n) ? [p] : [];
      });
    for (const f of walk(join(ROOT, 'src/renderer/src'))) {
      readFileSync(f, 'utf8')
        .split('\n')
        .forEach((l, i) => {
          if (old.test(l)) found.push(`${f.slice(ROOT.length + 1)}:${i + 1} ${l.trim()}`);
        });
    }
    expect(found).toEqual([]);
  });

  for (const theme of THEMES) {
    test(`DS-1 the contrast pairs hold in ${theme}`, () => {
      const p = palette(theme);
      const failing: string[] = [];
      const need = (fg: string, bg: string, min: number) => {
        const r = contrastRatio(p[fg]!, p[bg]!);
        if (r < min) failing.push(`${fg} on ${bg}: ${r.toFixed(2)} < ${min}`);
      };
      for (const bg of ['bg', 'surface', 'surface-2']) {
        need('ink', bg, 4.5);
        need('ink-2', bg, 4.5);
        // An age or a year as small text in the time hue.
        need('time-ink', bg, 4.5);
      }
      for (const bg of ['bg', 'surface']) {
        need('ink-3', bg, 4.5);
        need('accent', bg, 4.5);
      }
      need('on-accent', 'accent', 4.5);
      need('on-time', 'time', 4.5);
      const marks = [
        'time',
        'line-strong',
        'focus',
        ...COLOURS.map((t) => t.name).filter((n) => /^series-\d$/.test(n) || /^kind-/.test(n)),
      ];
      expect(marks.length).toBeGreaterThanOrEqual(10);
      for (const m of marks) need(m, 'surface', 3);
      expect(failing).toEqual([]);
    });
  }
});

/** CSS with comments and custom property declarations taken out. */
function withoutTokens(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[\w-]+\s*:[^;{}]*;/g, '');
}

function stylesheets(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? stylesheets(p) : n.endsWith('.css') ? [p] : [];
  });
}

const LITERAL = /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i;

describe('A60 EX-10 the imprint tokens on any element', () => {
  /** The colour and shadow declarations of a block, which the root and the element forms share. */
  const themed = (decls: Map<string, string>) =>
    new Map(
      [...COLOURS.map((t) => t.name), ...TOKENS.shadow.tokens.map((t) => t.name)].map((n) => [
        `--${n}`,
        decls.get(`--${n}`)?.toLowerCase(),
      ]),
    );
  const forms = (i: string) => [
    {
      theme: `${i}-light`,
      root: block(`:root${imp(i)}`, false),
      element: block(`[data-imprint='${i}']`, false),
    },
    {
      theme: `${i}-dark`,
      root: block(`:root:not([data-theme='light'])${imp(i)}`, true),
      element: block(`:root:not([data-theme='light']) [data-imprint='${i}']`, true),
    },
    {
      theme: `${i}-dark`,
      root: block(`:root[data-theme='dark']${imp(i)}`, false),
      element: block(`:root[data-theme='dark'] [data-imprint='${i}']`, false),
    },
  ];

  test("EX-10 every imprint's tokens are also declared for an element carrying data-imprint, in both themes, with the root's values", () => {
    for (const i of IMPRINTS) {
      for (const { theme, root, element } of forms(i)) {
        const want = palette(theme);
        for (const [name, value] of themed(element)) {
          expect(value, `${name} on the ${theme} element form`).toBe(
            want[name.slice(2)] ??
              TOKENS.shadow.tokens.find((t) => `--${t.name}` === name)!.value[theme]!.toLowerCase(),
          );
        }
        expect(themed(element), `${theme} element form against the root`).toEqual(themed(root));
      }
    }
  });

  test('EX-10 the light element form carries the display face and the aliases, so they resolve on the element', () => {
    for (const i of IMPRINTS) {
      const light = block(`[data-imprint='${i}']`, false);
      expect(light.get('--font-display')).toBe(`var(--font-display-${i})`);
      for (const a of ALIASES) {
        expect(light.get(`--${a.name}`), a.name).toBe(`var(--${a.value.replace(/[{}]/g, '')})`);
      }
    }
  });

  test("EX-10 the dial's settle is declared for an element carrying data-imprint, as on the root", () => {
    expect(block("[data-imprint='saga']", false).get('--settle')).toBe(
      block(':root', false).get('--settle'),
    );
    for (const i of IMPRINTS.slice(1)) {
      expect(block(`[data-imprint='${i}']`, false).get('--settle'), i).toBe(
        block(`:root${imp(i)}`, false).get('--settle'),
      );
    }
  });

  test('EX-10 the element forms never match the root: the dark ones are descendants of it', () => {
    const selectors = RULES.map((r: Rule) => r.selector);
    for (const i of IMPRINTS) {
      expect(selectors).toContain(`:root:not([data-theme='light']) [data-imprint='${i}']`);
      expect(selectors).toContain(`:root[data-theme='dark'] [data-imprint='${i}']`);
    }
  });
});

describe('A59 DS-1 no literal colour', () => {
  test('DS-1 theme.css holds no colour literal outside the token declarations', () => {
    const left = withoutTokens(THEME_CSS)
      .split('\n')
      .filter((l) => LITERAL.test(l));
    expect(left).toEqual([]);
  });

  test('DS-1 no other stylesheet under src/renderer/src declares a hex, rgb() or hsl() colour', () => {
    const found: string[] = [];
    for (const f of stylesheets(join(ROOT, 'src/renderer/src'))) {
      if (f === THEME_FILE) continue;
      const css = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      css.split('\n').forEach((l, i) => {
        if (LITERAL.test(l)) found.push(`${f.slice(ROOT.length + 1)}:${i + 1} ${l.trim()}`);
      });
    }
    expect(found).toEqual([]);
  });
});

describe('A59 DS-15 the type scale', () => {
  const styles = TOKENS.type.groups.flatMap((g) =>
    g.styles.map((s) => ({ ...s, family: s.family ?? g.family })),
  );
  const familyVar = (f: string) =>
    f.startsWith('display-') ? 'var(--font-display)' : `var(--font-${f})`;

  test('DS-15 tokens.json has the thirteen styles plus cjk', () => {
    expect(styles.map((s) => s.name)).toEqual([
      'display-xl',
      'display-lg',
      'title',
      'heading',
      'verse',
      'body',
      'body-strong',
      'label',
      'eyebrow',
      'caption',
      'numeral-xl',
      'numeral',
      'mono',
      'cjk',
    ]);
  });

  for (const s of styles) {
    test(`DS-15 .${s.name} sets the family, size, line height, weight and letter spacing of the scale`, () => {
      const decls = block(`.${s.name}`, false);
      expect(decls.get('font-family')).toBe(familyVar(s.family));
      expect(decls.get('font-size')).toBe(s.fontSize);
      expect(decls.get('line-height')).toBe(s.lineHeight);
      expect(decls.get('font-weight')).toBe(String(s.fontWeight));
      expect(decls.get('letter-spacing')).toBe(s.letterSpacing ?? 'normal');
      if (s.name.startsWith('numeral')) {
        expect(decls.get('font-variant-numeric')).toBe('tabular-nums');
      }
      if (s.name === 'eyebrow') expect(decls.get('text-transform')).toBe('uppercase');
    });
  }

  test('DS-15 display-xl, display-lg and title use the imprint face and are never italic', () => {
    const shared = RULES.find((r) => r.selector === '.display-xl, .display-lg, .title');
    expect(shared?.decls.get('font-style')).toBe('normal');
  });

  test('DS-15 every font size in theme.css is a size of the scale', () => {
    const sizes = new Set(styles.map((s) => s.fontSize));
    const used = [...THEME_CSS.matchAll(/font-size:\s*([^;]+);/g)].map((m) => m[1]!.trim());
    expect(used.filter((v) => !sizes.has(v))).toEqual([]);
  });
});
