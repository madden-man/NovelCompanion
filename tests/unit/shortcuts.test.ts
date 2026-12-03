import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { SHORTCUTS, SHORTCUT_IDS, ariaKeys, keys } from '../../src/shared/shortcuts';
import type { ShortcutId } from '../../src/shared/shortcuts';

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

/** Every `<kbd>` in the renderer's sources: its file and what is between the tags. */
const kbdSites = tsxUnder('src/renderer/src').flatMap((f) =>
  [...read(f).matchAll(/<kbd[^>]*>([\s\S]*?)<\/kbd>/g)].map((m) => ({
    file: f.replace('src/renderer/src/', ''),
    inner: m[1]!.trim(),
  })),
);
/** A site that reads the table, `<kbd>{keys('capture')}</kbd>`, gives its id. */
const tableId = (inner: string) => /^\{keys\('([A-Za-z]+)'\)\}$/.exec(inner)?.[1];

/** The text every `<kbd>` in the renderer prints: a literal, or the table's keys for the id it reads. */
const kbdTexts = new Set(
  kbdSites.map(({ inner }) => {
    const id = tableId(inner);
    return id ? keys(id as ShortcutId) : inner;
  }),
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
      Up: 'Move the chapter up',
      Down: 'Move the chapter down',
      'Alt Up': 'Move the list item up',
      'Alt Down': 'Move the list item down',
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

  test('EX-7 the table and the key handling agree on the chapter keys and the list item keys', () => {
    // A focused chapter bar moves with plain Up and Down (and Delete trashes it), no modifier.
    const scenes = read('src/renderer/src/workspace/outline/Scenes.tsx');
    expect(scenes).toMatch(
      /if \(e\.metaKey \|\| e\.ctrlKey \|\| e\.altKey \|\| e\.shiftKey\) return;\s*if \(e\.key === 'ArrowUp' \|\| e\.key === 'ArrowDown'\) \{\s*e\.preventDefault\(\);\s*p\.onSwap\(e\.key === 'ArrowUp' \? -1 : 1\);/,
    );
    expect(scenes).toContain(
      `aria-keyshortcuts="${ariaKeys('chapterUp')} ${ariaKeys('chapterDown')} Delete"`,
    );
    expect([keys('chapterUp'), keys('chapterDown')]).toEqual(['Up', 'Down']);
    // A list item's grip moves with Alt Up and Alt Down (IP-8).
    const lists = read('src/renderer/src/workspace/listsScreen.tsx');
    expect(lists).toMatch(
      /if \(!e\.altKey \|\| e\.metaKey \|\| e\.ctrlKey \|\| ro\.off\) return;\s*if \(e\.key !== 'ArrowUp' && e\.key !== 'ArrowDown'\) return;/,
    );
    expect(lists).toContain(`aria-keyshortcuts="${ariaKeys('listUp')} ${ariaKeys('listDown')}"`);
    expect([keys('listUp'), keys('listDown')]).toEqual(['Alt Up', 'Alt Down']);
  });

  test('EX-7 every kbd site under src/renderer/src prints a key the table knows or a bare Enter', () => {
    // Keys the table does not hold, each kept as the site prints it: the year grid's bar steps with
    // the arrows and deletes with Del; the switcher's ⏎ is decorative beside "Create and open"; the
    // chapter menu prints each item's glyph (Scenes.tsx), hidden from screen readers, which hear
    // its aria-keyshortcuts.
    const outside: Record<string, string[]> = {
      'workspace/timeline/gridShared.tsx': ['←', '→', 'Del'],
      'bibleMenu.tsx': ['⏎'],
      'workspace/outline/ChapterMenu.tsx': ['{it.keys}'],
      'workspace/settingsGroups.tsx': ['{s.keys}'],
    };
    const odd: string[] = [];
    for (const { file, inner } of kbdSites) {
      const id = tableId(inner);
      if (id) {
        if (!(SHORTCUT_IDS as readonly string[]).includes(id)) odd.push(`${file}: ${id}`);
        continue;
      }
      if (inner === 'Enter' || outside[file]?.includes(inner)) continue;
      odd.push(`${file}: ${inner}`);
    }
    expect(odd).toEqual([]);
    // No site prints a table key as a literal: each reads it from the table.
    const literal = kbdSites.filter(({ inner }) => SHORTCUTS.some((s) => s.keys === inner));
    expect(literal).toEqual([]);
    // The sites the table was written from, each reading its row.
    const reads = (file: string) =>
      kbdSites.filter((k) => k.file === file).map((k) => tableId(k.inner) ?? k.inner);
    expect(reads('workspace/Workspace.tsx')).toEqual(['year']);
    expect(reads('workspace/capture.tsx')).toEqual(['capture', 'Enter', 'askInstead', 'file']);
    expect(reads('workspace/claude.tsx')).toEqual(['ask', 'file']);
    expect(reads('workspace/undo.tsx')).toEqual(['undo']);
    expect(reads('workspace/sessions/lectern.tsx')).toEqual(['close']);
    expect(reads('workspace/sessions/relevant.tsx')).toEqual(['lectern']);
    expect(reads('workspace/timeline/gridShared.tsx')).toEqual(['←', '→', 'rename', 'Del']);
    // The Settings group prints every row of the table.
    expect(read('src/renderer/src/workspace/settingsGroups.tsx')).toMatch(
      /SHORTCUTS\.map\(\(s\) => \([\s\S]*?<kbd>\{s\.keys\}<\/kbd>[\s\S]*?\{s\.does\}/,
    );
    // Fourteen files hold key caps, the Settings group besides.
    expect(new Set(kbdSites.map((k) => k.file)).size).toBe(15);
  });
});
