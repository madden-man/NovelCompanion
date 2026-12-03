import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A59 (DS-1): a one-off that prints the token blocks of `theme.css` from
 * `docs/design/tokens.json`, in the artifact shape: bare `:root` is Family
 * saga light, the imprints under it, the three darks under the system dark
 * preference and again under `data-theme='dark'`. The committed artefact is
 * the CSS; run `node scripts/theme-tokens.ts` and paste the output when the
 * tokens change. `tests/unit/design-tokens.test.ts` checks the two agree.
 */

type PerTheme = Record<string, string>;
interface Token {
  name: string;
  value: string | PerTheme;
}
interface Tokens {
  color: { tokens: Token[] };
  type: { families: Record<string, string> };
  spacing: { tokens: { name: string; value: string }[] };
  radius: { tokens: { name: string; value: string }[] };
  shadow: { tokens: { name: string; value: PerTheme }[] };
}

const root = join(import.meta.dirname, '..');
const t = JSON.parse(readFileSync(join(root, 'docs/design/tokens.json'), 'utf8')) as Tokens;

const IMPRINTS = ['saga', 'fantasy', 'poetry'] as const;
const colours = t.color.tokens.filter((k) => typeof k.value !== 'string');
const aliases = t.color.tokens.filter((k) => typeof k.value === 'string');

function themeLines(theme: string, pad: string): string[] {
  return [
    ...colours.map((k) => `${pad}--${k.name}: ${(k.value as PerTheme)[theme]};`),
    ...t.shadow.tokens.map((k) => `${pad}--${k.name}: ${k.value[theme]};`),
  ];
}

const out: string[] = [];
const block = (sel: string, lines: string[], pad = '') => {
  out.push(`${pad}${sel} {`, ...lines, `${pad}}`);
};

block(':root', [
  '  color-scheme: light;',
  ...themeLines('saga-light', '  '),
  ...aliases.map((k) => `  --${k.name}: var(--${(k.value as string).replace(/[{}]/g, '')});`),
  ...t.spacing.tokens.map((k) => `  --${k.name}: ${k.value};`),
  ...t.radius.tokens.map((k) => `  --${k.name}: ${k.value};`),
  ...Object.entries(t.type.families).map(([n, v]) => `  --font-${n}: ${v};`),
  '  --font-display: var(--font-display-saga);',
]);
for (const i of IMPRINTS.slice(1)) {
  block(`:root[data-imprint='${i}']`, [
    ...themeLines(`${i}-light`, '  '),
    `  --font-display: var(--font-display-${i});`,
  ]);
}
out.push('@media (prefers-color-scheme: dark) {');
for (const i of IMPRINTS) {
  const sel = `:root:not([data-theme='light'])${i === 'saga' ? '' : `[data-imprint='${i}']`}`;
  block(
    sel,
    [...(i === 'saga' ? ['    color-scheme: dark;'] : []), ...themeLines(`${i}-dark`, '    ')],
    '  ',
  );
}
out.push('}');
for (const i of IMPRINTS) {
  const sel = `:root[data-theme='dark']${i === 'saga' ? '' : `[data-imprint='${i}']`}`;
  block(sel, ['  color-scheme: dark;', ...themeLines(`${i}-dark`, '  ')]);
}
process.stdout.write(`${out.join('\n')}\n`);
