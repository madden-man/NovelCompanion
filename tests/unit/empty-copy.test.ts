import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

const ROOT = join(import.meta.dirname, '../..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

/** Every `.ts` and `.tsx` file under a folder. */
function sourcesUnder(dir: string): string[] {
  return readdirSync(join(ROOT, dir)).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(join(ROOT, path)).isDirectory()) return sourcesUnder(path);
    return /\.tsx?$/.test(path) ? [path] : [];
  });
}

/** A line that is a comment, so its words are never on screen. */
const comment = (line: string) => /^\s*(\/\/|\/?\*)/.test(line);

/**
 * Every "No ... yet" and "Nothing ... yet" the renderer can put on screen: a
 * string, a template or JSX text that starts with the words. Interpolations
 * stay in, as `${props.year}`.
 */
const lines = sourcesUnder('src/renderer/src').flatMap((file) =>
  read(file)
    .split('\n')
    .flatMap((line, i) =>
      comment(line)
        ? []
        : [...line.matchAll(/(?<=['"`>{]\s*)(?:No|Nothing) [^'"`<>\n]*?\byet\b\.?/g)].map((m) => ({
            where: `${file.replace('src/renderer/src/', '')}:${i + 1}`,
            text: m[0],
          })),
    ),
);

/**
 * Values of a field, not empty states, that stay as they are (the A60 finish
 * brief): the romanization a glossary term's hover shows when it has none.
 */
const FIELD_VALUES = new Set(['No romanization yet']);

/** The IP-19 instruction words: an empty state says what is missing, never how. */
const INSTRUCTION = /\b(click|press|type|use|to add)\b/i;

describe('EX-8 the empty states say what is missing', () => {
  test('EX-8 IP-19 every No or Nothing yet line in the renderer ends with a full stop and holds no instruction word', () => {
    // The sites the finish brief names, so a reader that stops matching fails here first.
    expect(lines.length).toBeGreaterThanOrEqual(20);
    const wrong = lines.filter(
      ({ text }) =>
        !FIELD_VALUES.has(text) &&
        (!/^(?:No|Nothing) .* yet\.$/.test(text) || INSTRUCTION.test(text)),
    );
    expect(wrong).toEqual([]);
  });

  test('EX-8 IP-19 every EmptyState sentence is one sentence with no instruction word', () => {
    const sentences = sourcesUnder('src/renderer/src').flatMap((file) =>
      [...read(file).matchAll(/<EmptyState[\s\S]*?sentence=(?:"([^"]+)"|\{`([^`]+)`\})/g)].map(
        // An interpolation reads as one word, so its dots are not sentence ends.
        (m) => ({ file, text: (m[1] ?? m[2] ?? '').replace(/\$\{[^}]*\}/g, 'X') }),
      ),
    );
    expect(sentences.length).toBeGreaterThanOrEqual(15);
    for (const { file, text } of sentences) {
      expect(text, file).toMatch(/^[A-Z][^.]*\.$/);
      expect(text, file).not.toMatch(INSTRUCTION);
    }
  });
});
