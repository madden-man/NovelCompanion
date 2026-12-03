import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { SHORTCUTS, SHORTCUT_IDS, ariaKeys, keys } from '../../src/shared/shortcuts';

const ROOT = join(import.meta.dirname, '../..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

/** Every `.tsx` file under a folder. */
function tsxUnder(dir: string): string[] {
  return readdirSync(join(ROOT, dir)).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(join(ROOT, path)).isDirectory()) return tsxUnder(path);
    return path.endsWith('.tsx') ? [path] : [];
  });
}

/** The text of every literal `<kbd>` in the renderer today. */
const kbdTexts = new Set(
  tsxUnder('src/renderer/src').flatMap((f) =>
    [...read(f).matchAll(/<kbd[^>]*>([^<{]+)<\/kbd>/g)].map((m) => m[1]!.trim()),
  ),
);

describe('EX-7 the shortcuts table', () => {
  test('EX-7 every shortcut is in the table once, with its keys and what it does', () => {
    expect(SHORTCUTS.map((s) => s.id)).toEqual([...SHORTCUT_IDS]);
    expect(new Set(SHORTCUTS.map((s) => s.id)).size).toBe(SHORTCUTS.length);
    expect(new Set(SHORTCUTS.map((s) => s.keys)).size).toBe(SHORTCUTS.length);
    expect(Object.fromEntries(SHORTCUTS.map((s) => [s.keys, s.does]))).toEqual({
      'Cmd K': 'Add to the bible',
      'Cmd J': 'Ask Claude',
      'Cmd T': 'Story time',
      'Cmd Z': 'Undo',
      'Shift Cmd Z': 'Redo',
      'Cmd Shift L': 'The lectern',
      'Cmd Enter': 'File',
      'Alt Enter': 'Ask Claude instead',
      F2: 'Rename',
      'Cmd ]': 'Indent a scene',
      'Cmd [': 'Outdent a scene',
      'Alt Up': 'Move the chapter up',
      'Alt Down': 'Move the chapter down',
      Esc: 'Close',
    });
    expect(keys('capture')).toBe('Cmd K');
    expect(ariaKeys('redo')).toBe('Shift+Meta+Z');
  });

  test('EX-7 the table has no em dash and every row is in sentence case', () => {
    for (const s of SHORTCUTS) {
      for (const text of [s.keys, s.does, s.aria]) expect(text, s.id).not.toMatch(/\u2014|--/);
      expect(s.does[0], s.id).toBe(s.does[0]!.toUpperCase());
      // Claude is a name; every other word after the first is lower case.
      expect(s.does.slice(1).replace('Claude', 'claude'), s.id).not.toMatch(/\b[A-Z][a-z]/);
    }
  });

  test('EX-7 the key text is what the key caps print today', () => {
    for (const id of [
      'capture',
      'ask',
      'askInstead',
      'file',
      'close',
      'rename',
      'lectern',
      'year',
      'undo',
    ] as const) {
      expect(kbdTexts.has(keys(id)), `${id}: ${keys(id)}`).toBe(true);
    }
    // The renderer's aria-keyshortcuts for these controls say the same keys.
    expect(read('src/renderer/src/workspace/undoControls.tsx')).toContain(
      `aria-keyshortcuts="${ariaKeys('undo')}"`,
    );
    expect(read('src/renderer/src/workspace/undoControls.tsx')).toContain(
      `aria-keyshortcuts="${ariaKeys('redo')}"`,
    );
    expect(read('src/renderer/src/workspace/YearDial.tsx')).toContain(
      `aria-keyshortcuts="${ariaKeys('year')}"`,
    );
    expect(read('src/renderer/src/workspace/sessions/relevant.tsx')).toContain(
      `aria-keyshortcuts="${ariaKeys('lectern')}"`,
    );
  });

  test('EX-7 the table and the key handling agree on Cmd K, Cmd J, Cmd T, Cmd Z, Shift Cmd Z and Cmd Shift L', () => {
    // The main process takes Cmd T, Cmd Z and Shift Cmd Z before the page (src/main/index.ts).
    const main = read('src/main/index.ts');
    expect(main).toMatch(/key === 't' && !input\.shift\)[\s\S]{0,200}command: 'storyTime'/);
    expect(main).toMatch(/if \(key !== 'z'\) return;[\s\S]{0,200}input\.shift \? 'redo' : 'undo'/);
    expect(keys('year')).toBe('Cmd T');
    expect([keys('undo'), keys('redo')]).toEqual(['Cmd Z', 'Shift Cmd Z']);
    // The renderer takes the others: Cmd K the capture box, Cmd J the Claude panel, Cmd Shift L the lectern.
    expect(read('src/renderer/src/workspace/capture.tsx')).toMatch(
      /\(e\.metaKey \|\| e\.ctrlKey\) && !e\.shiftKey && !e\.altKey && e\.key\.toLowerCase\(\) === 'k'/,
    );
    expect(keys('capture')).toBe('Cmd K');
    expect(read('src/renderer/src/workspace/claude.tsx')).toMatch(
      /\(e\.metaKey \|\| e\.ctrlKey\) && !e\.shiftKey && !e\.altKey && e\.key\.toLowerCase\(\) === 'j'/,
    );
    expect(keys('ask')).toBe('Cmd J');
    const lectern = read('src/renderer/src/workspace/sessions/relevant.tsx');
    expect(lectern).toMatch(
      /if \(!\(e\.metaKey \|\| e\.ctrlKey\) \|\| !e\.shiftKey \|\| e\.altKey\) return;\s*if \(e\.key\.toLowerCase\(\) !== 'l'\) return;/,
    );
    expect(keys('lectern')).toBe('Cmd Shift L');
  });
});
