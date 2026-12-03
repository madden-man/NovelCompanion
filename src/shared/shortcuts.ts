/**
 * A60 (EX-7): every shortcut the app has and what it does, in one table.
 * `keys` is the text a key cap prints (`<kbd>{keys('capture')}</kbd>`);
 * `aria` is the same keys as `aria-keyshortcuts` writes them. Settings lists
 * the table under Shortcuts; the phone shows no key caps.
 */

export const SHORTCUT_IDS = [
  'capture',
  'ask',
  'year',
  'undo',
  'redo',
  'lectern',
  'file',
  'askInstead',
  'rename',
  'indent',
  'outdent',
  'chapterUp',
  'chapterDown',
  'listUp',
  'listDown',
  'close',
] as const;
export type ShortcutId = (typeof SHORTCUT_IDS)[number];

export interface Shortcut {
  id: ShortcutId;
  /** What the key cap prints, for example "Cmd K". */
  keys: string;
  /** What the shortcut does, in the words Settings lists it with. */
  does: string;
  /** The keys as `aria-keyshortcuts` names them, for example "Meta+K". */
  aria: string;
}

export const SHORTCUTS: readonly Shortcut[] = [
  { id: 'capture', keys: 'Cmd K', does: 'Add to the bible', aria: 'Meta+K' },
  { id: 'ask', keys: 'Cmd J', does: 'Ask Claude', aria: 'Meta+J' },
  { id: 'year', keys: 'Cmd T', does: 'Story time', aria: 'Meta+T' },
  { id: 'undo', keys: 'Cmd Z', does: 'Undo', aria: 'Meta+Z' },
  { id: 'redo', keys: 'Shift Cmd Z', does: 'Redo', aria: 'Shift+Meta+Z' },
  { id: 'lectern', keys: 'Cmd Shift L', does: 'The lectern', aria: 'Meta+Shift+L' },
  { id: 'file', keys: 'Cmd Enter', does: 'File', aria: 'Meta+Enter' },
  { id: 'askInstead', keys: 'Alt Enter', does: 'Ask Claude instead', aria: 'Alt+Enter' },
  { id: 'rename', keys: 'F2', does: 'Rename', aria: 'F2' },
  { id: 'indent', keys: 'Cmd ]', does: 'Indent a scene', aria: 'Meta+]' },
  { id: 'outdent', keys: 'Cmd [', does: 'Outdent a scene', aria: 'Meta+[' },
  { id: 'chapterUp', keys: 'Up', does: 'Move the chapter up', aria: 'ArrowUp' },
  { id: 'chapterDown', keys: 'Down', does: 'Move the chapter down', aria: 'ArrowDown' },
  { id: 'listUp', keys: 'Alt Up', does: 'Move the list item up', aria: 'Alt+ArrowUp' },
  { id: 'listDown', keys: 'Alt Down', does: 'Move the list item down', aria: 'Alt+ArrowDown' },
  { id: 'close', keys: 'Esc', does: 'Close', aria: 'Escape' },
];

const BY_ID = new Map(SHORTCUTS.map((s) => [s.id, s]));

/** The text a key cap prints for a shortcut, for example `keys('capture')` is "Cmd K". */
export function keys(id: ShortcutId): string {
  return (BY_ID.get(id) as Shortcut).keys;
}

/** The `aria-keyshortcuts` value for a shortcut. */
export function ariaKeys(id: ShortcutId): string {
  return (BY_ID.get(id) as Shortcut).aria;
}
