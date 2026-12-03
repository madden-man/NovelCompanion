/**
 * EX-3: a chapter's manuscript text (MS-5) as a poem for `scanPoem`. Each
 * block goes through the same plain-text step the Continuity checker uses
 * (`plainText`, as `manuscriptLines` does), but the blank lines between
 * stanzas are kept, which `manuscriptLines` and `plainText` over the whole
 * text would drop. Pure, no I/O.
 *
 * Where any paragraph holds line breaks, a paragraph is a stanza (the Word
 * import keeps a line break inside a paragraph). Where every paragraph is one
 * line, the paragraphs are the lines and a scene break (`* * *`) parts the
 * stanzas.
 */
import { asMarkdown, plainText } from '../markdown';

const SCENE_BREAK = '* * *';

export function poemText(stored: unknown): string {
  const text = typeof stored === 'string' ? stored : '';
  if (!text.trim()) return '';
  const paragraphs = asMarkdown(text)
    .split(/\n[ \t]*\n/)
    .map((block) => plainText(block))
    .filter((p) => p !== '')
    .map((p) => p.split('\n').map((l) => (l.trim() === SCENE_BREAK ? '' : l)));
  const stanzas = paragraphs.some((p) => p.filter((l) => l !== '').length > 1);
  const lines: string[] = [];
  for (const p of paragraphs) {
    if (stanzas && lines.length > 0) lines.push('');
    lines.push(...p);
  }
  // One blank line between stanzas, none at either end.
  const out: string[] = [];
  for (const l of lines) {
    if (l === '' && (out.length === 0 || out[out.length - 1] === '')) continue;
    out.push(l);
  }
  while (out[out.length - 1] === '') out.pop();
  return out.join('\n');
}
