import { expect, test } from '@playwright/test';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { collectionInfo, entryTitle } from '../../src/shared/schema';
import type { EntryCollection } from '../../src/shared/schema';
import { readFixture } from '../helpers/loadFixture';
import { readSupplement } from '../helpers/briefFixture';
import type { Invoke } from '../helpers/t5';
import {
  APP_MENU_ITEMS,
  RAIL_SCREENS,
  changes,
  fileDb,
  invokeVia,
  launch,
  rail,
  seedFixture,
} from './helpers';
import type { TestDb } from './helpers';

/**
 * NF-2: every action is reachable by keyboard. Nothing here clicks: each
 * screen is opened by tabbing to its rail button (or to the App menu and
 * arrowing to its item, SM-6) and pressing Enter, every
 * visible control on it is shown to take focus with Tab, and each screen's
 * primary controls are activated with Enter, Space, typing, or the app's
 * shortcuts, with the visible result asserted.
 */
let db: TestDb;
let app: ElectronApplication;
let page: Page;
let invoke: Invoke;

const SLUG = 'keyboard';
const KEY = 'sk-ant-api03-e2e-test-key-0123456789abcdef';
const fixture = readFixture();

test.describe.configure({ mode: 'serial' });

function strip(d: Record<string, unknown>): Record<string, unknown> {
  const { createdAt: _c, modifiedAt: _m, ...rest } = d;
  return rest;
}

test.beforeAll(async () => {
  test.setTimeout(300_000);
  db = fileDb();
  ({ app, page } = await launch(db));
  invoke = invokeVia(page);
  await invoke('bible.create', { slug: SLUG, name: 'Keyboard' });
  await invoke('bible.open', { slug: SLUG });
  await expect(page.getByTestId('workspace')).toBeVisible();
  const order = ['customSections', ...Object.keys(fixture).filter((c) => c !== 'customSections')];
  for (const c of order) {
    if (c === 'lists' || !fixture[c]?.length) continue;
    await seedFixture(
      invoke,
      fixture[c]!.map((d) => ({ collection: c as never, data: strip(d) })),
    );
  }
  // PL-5: the Outline's scene fields hold text, so a Tab that indented instead of leaving would trap the walk.
  await invoke('sceneOutline.set', { text: OUTLINE, breaks: { CH1: 0, CH2: 2, CH3: 4 } });
});

const OUTLINE = [
  '- Mara reads the archive door',
  '  - She finds the key',
  '- Two kitchens at dawn',
  '- The kettle',
  '- Wedding in the rain',
].join('\n');

test.afterAll(async () => {
  await app?.close();
});

const isFocused = (loc: Locator) =>
  loc.evaluate((el) => el === document.activeElement || el.contains(document.activeElement));

/** Start the Tab order again from the top of the page. Not a click: nothing is pressed. */
async function fromTop() {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

/** Press Tab (or Shift+Tab) until the control has focus; fail when it never does. */
async function tabTo(loc: Locator, max = 300, key: 'Tab' | 'Shift+Tab' = 'Tab') {
  await expect(loc).toBeVisible();
  for (let i = 0; i < max; i++) {
    if (await isFocused(loc)) return;
    await page.keyboard.press(key);
  }
  throw new Error(`Tab never reached ${String(loc)}`);
}

/** Tab to a control and press a key on it. */
async function press(loc: Locator, key = 'Enter') {
  await tabTo(loc);
  await page.keyboard.press(key);
}

const nav = () => page.getByRole('navigation', { name: 'Sections' });

/**
 * Open a screen from the rail with the keyboard (SM-6). One of the eight is
 * reached by Tab; an App menu item by Tab to the App button, Enter, and the
 * arrow keys to the item.
 */
async function go(screen: string) {
  const button = rail(page, screen);
  await fromTop();
  if ((APP_MENU_ITEMS as readonly string[]).includes(screen)) {
    const app = nav().getByTestId('app-menu-button');
    await press(app);
    const menu = nav().getByRole('menu');
    await expect(menu).toBeVisible();
    for (let i = 0; i < APP_MENU_ITEMS.length && !(await isFocused(button)); i++) {
      await page.keyboard.press('ArrowDown');
    }
    await expect(button).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu).toBeHidden();
  } else {
    await press(button);
  }
  await expect(button).toHaveAttribute('aria-current', 'page');
}

/** Pick an option of a select by typing its label, then let the type-ahead forget it. */
async function typeInto(select: Locator, label: string) {
  await tabTo(select);
  await page.keyboard.type(label);
  await page.waitForTimeout(1100);
}

/**
 * Tab through the whole page once, marking every element that takes focus,
 * and return the visible, enabled controls that never did. Controls inside a
 * closed disclosure are left out: they appear when it opens.
 */
async function unreachable(scope?: string): Promise<string[]> {
  // A screen can render more controls once its data loads, so a miss gets one more full walk.
  const left = await walk(scope);
  return left.length ? walk(scope) : left;
}

async function walk(scope?: string): Promise<string[]> {
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('[data-kb-seen]'))
      el.removeAttribute('data-kb-seen');
  });
  await fromTop();
  const total = await page.evaluate(() => document.querySelectorAll('*').length);
  let first: string | null = null;
  for (let i = 0; i < Math.min(total, 1500); i++) {
    await page.keyboard.press('Tab');
    const id = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return 'body';
      if (el.hasAttribute('data-kb-seen')) return el.getAttribute('data-kb-seen')!;
      const mark = `kb${document.querySelectorAll('[data-kb-seen]').length}`;
      el.setAttribute('data-kb-seen', mark);
      return `new:${mark}`;
    });
    if (first === null) first = id.replace(/^new:/, '');
    else if (id === first) break;
  }
  return page.evaluate((scopeSel) => {
    const root = scopeSel ? document.querySelector(scopeSel)! : document;
    const controls =
      'button, a[href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"]), [role=button], [role=link], [contenteditable=true]';
    return [...root.querySelectorAll(controls)]
      .filter((el) => {
        const box = (el as HTMLElement).getBoundingClientRect();
        if (box.width === 0 || box.height === 0) return false;
        if (getComputedStyle(el).visibility === 'hidden') return false;
        if ((el as HTMLButtonElement).disabled || el.closest('[inert], fieldset:disabled'))
          return false;
        if (el.getAttribute('tabindex') === '-1') return false;
        // Inside a closed details nothing is reachable but that details' own summary;
        // a menu nested in a closed menu is hidden with it (SM-7's Move to part).
        for (let d = el.closest('details'); d; d = d.parentElement?.closest('details') ?? null) {
          if (!d.open && !(el.tagName === 'SUMMARY' && el.parentElement === d)) return false;
        }
        // A radio group is one Tab stop; arrow keys move inside it.
        if (el instanceof HTMLInputElement && el.type === 'radio') {
          const group = document.querySelectorAll(`input[type=radio][name="${el.name}"]`);
          return ![...group].some((r) => r.hasAttribute('data-kb-seen'));
        }
        return !el.hasAttribute('data-kb-seen') && !el.querySelector('[data-kb-seen]');
      })
      .map((el) => {
        const name =
          el.getAttribute('aria-label') ||
          (el as HTMLElement).innerText ||
          el.getAttribute('placeholder') ||
          el.getAttribute('data-testid') ||
          el.id;
        return `${el.tagName.toLowerCase()} "${String(name).slice(0, 60).replace(/\s+/g, ' ')}"`;
      });
  }, scope);
}

const status = () => page.getByTestId('status-bar');
const topBar = () => page.getByTestId('top-bar');
const editor = () => page.getByTestId('editor');

test('NF-2 SM-6 KB-8 every screen in the rail and every App menu item opens from the keyboard, and every control on it takes focus with Tab', async () => {
  test.setTimeout(600_000);
  // SM-6: the eight screens and the App button; the menu is closed.
  expect(await nav().getByRole('button').allTextContents()).toEqual([...RAIL_SCREENS, 'App']);
  const missed: Record<string, string[]> = {};
  for (const screen of [...RAIL_SCREENS, ...APP_MENU_ITEMS]) {
    await go(screen);
    const left = await unreachable();
    if (left.length) missed[screen] = left;
  }
  // Tabbing through the Outline's scene text left every line as it was (PL-5).
  expect((await invoke('sceneOutline.get', {})).text).toBe(OUTLINE);
  // The second tabs of Continuity checker and Cultural data, by the arrow keys.
  for (const [screen, tab] of [
    ['Continuity checker', 'Manuscript'],
    ['Cultural data', 'Eras'],
  ] as const) {
    await go(screen);
    await press(page.getByRole('tab', { selected: true }), 'ArrowRight');
    await expect(page.getByRole('tab', { name: tab, exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const left = await unreachable();
    if (left.length) missed[`${screen}: ${tab}`] = left;
  }
  // The Desk, from the top bar's Desk button (DS-9; test id top-relevant).
  await fromTop();
  await press(topBar().getByTestId('top-relevant'));
  await expect(page.getByTestId('relevant-view')).toBeVisible();
  const left = await unreachable();
  if (left.length) missed['Desk'] = left;
  expect(missed).toEqual({});
});

test('EX-6 every rail item shows an icon and its label', async () => {
  const buttons = page.getByTestId('rail-main').getByRole('button');
  await expect(buttons).toHaveText([...RAIL_SCREENS]);
  const looks = await buttons.evaluateAll((all) =>
    all.map((b) => {
      const icon = b.querySelector('svg');
      // The tokens as this button resolves them.
      const probe = document.createElement('span');
      b.appendChild(probe);
      probe.style.color = 'var(--ink-2)';
      const ink2 = getComputedStyle(probe).color;
      probe.style.color = 'var(--accent)';
      const accent = getComputedStyle(probe).color;
      probe.remove();
      return {
        label: b.textContent?.trim() ?? '',
        active: b.getAttribute('aria-current') === 'page',
        icon: icon
          ? {
              size: [icon.getAttribute('width'), icon.getAttribute('height')],
              stroke: icon.getAttribute('stroke'),
              hidden: icon.getAttribute('aria-hidden'),
              color: getComputedStyle(icon).color,
              path: icon.querySelector('path')?.getAttribute('d') ?? '',
              before: icon === b.firstElementChild,
            }
          : null,
        labelColor: getComputedStyle(b).color,
        ink2,
        accent,
      };
    }),
  );
  expect(looks.filter((l) => l.active)).toHaveLength(1);
  for (const l of looks) {
    expect(l.label, 'a label beside the icon').not.toBe('');
    expect(l.icon, `${l.label}: icon`).not.toBeNull();
    expect(l.icon!.size, l.label).toEqual(['18', '18']);
    expect(l.icon!.stroke, l.label).toBe('currentColor');
    expect(l.icon!.hidden, l.label).toBe('true');
    expect(l.icon!.path, l.label).not.toBe('');
    expect(l.icon!.before, `${l.label}: the icon comes before the name`).toBe(true);
    // ink-2 at rest, accent when active; the label keeps its own colour.
    expect(l.icon!.color, l.label).toBe(l.active ? l.accent : l.ink2);
    expect(l.labelColor, l.label).not.toBe(l.accent);
  }
  // Every screen has its own icon.
  expect(new Set(looks.map((l) => l.icon!.path)).size).toBe(looks.length);
});

test('NF-2 SM-6 every section list opens from Search and filters by keyboard, opens an entry into its editor, and every editor control takes focus', async () => {
  test.setTimeout(600_000);
  const sections = Object.keys(collectionInfo) as EntryCollection[];
  const missed: Record<string, string[]> = {};
  let opened = 0;
  for (const c of sections) {
    const info = collectionInfo[c];
    await go('Search and filters');
    const view = page.getByTestId('search-view');
    await typeInto(view.getByLabel('Section'), info.plural);
    await expect(view.getByLabel('Section')).toHaveValue(c);
    await press(view.getByTestId('search-open-section'));
    if (c === 'moments') {
      // A50: moments have one door: their list is the Backstory screen, where the dialog edits one.
      await expect(page.getByRole('heading', { name: 'Backstory', level: 2 })).toBeVisible();
      continue;
    }
    const list = page.getByTestId('entry-list');
    const empty = page.getByText(`No ${info.plural.toLowerCase()} yet.`, { exact: true });
    await expect(page.getByRole('heading', { name: info.plural, level: 2 })).toBeVisible();
    const stored = (await invoke('entry.list', { collection: c, trash: 'exclude' })).entries;
    const rows = list.locator('button.entry-row');
    const titles = new Set(stored.map((e) => entryTitle(e.entry)));
    const rowTitle = async () => (await rows.first().innerText()).split('\n')[0]!.trim();
    if (stored.length) {
      await expect(rows).toHaveCount(stored.length);
      await expect.poll(async () => titles.has(await rowTitle())).toBe(true);
    } else await expect(empty).toBeVisible();
    const first = rows.first();
    if (stored.length) {
      const title = await rowTitle();
      await press(first);
      await expect(editor()).toBeVisible();
      await expect(editor()).toContainText(title.slice(0, 12));
      opened += 1;
    } else {
      await press(
        page.getByRole('button', { name: `New ${info.singular.toLowerCase()}`, exact: true }),
      );
      await expect(
        page.getByRole('button', { name: `Create ${info.singular.toLowerCase()}` }),
      ).toBeVisible();
    }
    const left = await unreachable();
    if (left.length) missed[info.plural] = left;
  }
  // A50: one fewer than before, the moments, whose list is now Backstory. A53: one fewer again, books.
  expect(opened).toBeGreaterThan(10);
  expect(missed).toEqual({});
});

test('NF-2 ED-1 a new character is made, edited, and saved from the keyboard', async () => {
  await go('Characters');
  await press(page.getByRole('button', { name: 'New character', exact: true }));
  await tabTo(page.getByRole('textbox', { name: 'Full name' }));
  await page.keyboard.type('Keyboard Person');
  await press(page.getByRole('button', { name: 'Create character' }));
  await expect(editor()).toBeVisible();
  await expect(editor().getByTestId('autosave')).toHaveText('Saved');
  const role = editor().locator('[data-field="role"] [role="textbox"]');
  await tabTo(role);
  await page.keyboard.type('Tacoma');
  await expect(editor().getByTestId('autosave')).toHaveText('Saved');
  const saved = await invoke('entry.list', { collection: 'characters', trash: 'exclude' });
  expect(saved.entries.some((e) => e.entry.role === 'Tacoma')).toBe(true);
});

test('NF-2 TM-3 the top bar: the story year box, the Writing picker, and the Desk button', async () => {
  await go('Questions');
  await fromTop();
  const year = topBar().getByRole('spinbutton', { name: 'Story year' });
  await tabTo(year);
  await page.keyboard.press('Meta+a');
  await page.keyboard.type('2050');
  await page.keyboard.press('Enter');
  await expect(status()).toContainText('Story time 2050');
  const writing = topBar().getByLabel('Writing', { exact: true });
  await tabTo(writing);
  await page.keyboard.type('Chapter 5');
  await expect(writing).not.toHaveValue('');
  await expect(status()).not.toContainText('Story time 2050');
  await press(topBar().getByTestId('top-relevant'));
  await expect(topBar().getByTestId('top-relevant')).toHaveAttribute('aria-current', 'page');
});

test('NF-2 FT-8 the tree: a person opens in the inspector with I, and Fit to window answers Enter', async () => {
  await go('Family tree');
  const daniel = page.locator('g.tnode[data-person="H3"]');
  await press(daniel, 'i');
  await expect(page.getByTestId('tree-inspector').getByTestId('inspector-name')).toHaveText(
    'Daniel Hale',
  );
  await press(page.getByRole('button', { name: 'Fit to window' }));
  await expect(page.getByTestId('tree-svg')).toBeVisible();
});

test('NF-2 SM-8 the world events grid by keyboard', async () => {
  await go('World events');
  const grid = page.getByTestId('world-grid');
  const category = page
    .getByRole('group', { name: 'Categories' })
    .getByLabel('Category', { exact: true });
  await tabTo(category);
  await page.keyboard.type('Technology');
  await expect(category).toHaveValue('technology');
  await expect(grid.locator('.wg-group')).toHaveCount(1);
  // Type-ahead on a select forgets what was typed after a second.
  await page.waitForTimeout(1200);
  await page.keyboard.type('All');
  await expect(category).toHaveValue('');
  // The markers are one Tab stop; ArrowDown moves to the next, Enter opens it.
  const stop = grid.locator('.wg-marker[tabindex="0"]');
  await tabTo(stop.first());
  const first = await stop.getAttribute('data-id');
  await page.keyboard.press('ArrowDown');
  const next = page.locator('.wg-marker:focus');
  await expect(next).not.toHaveAttribute('data-id', first ?? '');
  const id = await next.getAttribute('data-id');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('timeline-editor').getByTestId('editor')).toHaveAttribute(
    'data-entry-id',
    id ?? '',
  );
});

test('NF-2 KB-2 TL-2 TL-5 the year view is the dialog: the top bar button opens it, and Lived through opens and picks by typing', async () => {
  await go('Questions');
  const open = topBar().getByTestId('top-open-year');
  await fromTop();
  await press(open);
  const dialog = page.getByTestId('story-time-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('time-states')).toContainText('Margaret Hale');
  const lived = dialog.getByTestId('time-lived');
  await press(lived.locator('summary'));
  await tabTo(lived.getByRole('combobox'));
  await page.keyboard.type('Ruth');
  await expect(lived.getByTestId('lived-through')).toContainText('Ruth Hale');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
});

test('NF-2 KB-2 TL-7 compare in the dialog: Cmd+T, Enter on the disclosure, and two characters picked by typing fill the table', async () => {
  await go('Questions');
  await page.keyboard.press('Meta+t');
  const dialog = page.getByTestId('story-time-dialog');
  await expect(dialog).toBeVisible();
  const view = dialog.getByTestId('time-compare');
  await press(view.locator('summary'));
  const [a, b] = [view.getByRole('combobox').nth(0), view.getByRole('combobox').nth(1)];
  await tabTo(a);
  await page.keyboard.type('Margaret');
  await tabTo(b);
  await page.keyboard.type('Zhou Meiling');
  await expect(view.getByTestId('compare-table')).toContainText('Zhou Meiling');
  await expect(view.getByTestId('compare-table').locator('tbody tr').first()).toBeVisible();
  expect(await unreachable('[data-testid="story-time-dialog"]')).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('NF-2 SM-11 CU-2 GL-1 Cultural data, its Eras tab, and the place tree and glossary table in the App menu answer the keyboard', async () => {
  await go('Cultural data');
  const tabs = page.getByRole('tablist', { name: 'Cultural data' });
  const tab = (name: string) => tabs.getByRole('tab', { name, exact: true });
  await expect(tab('Communities')).toHaveAttribute('aria-selected', 'true');
  const culture = page.getByTestId('culture-view');
  await typeInto(culture.getByLabel('Community', { exact: true }), 'Portland');
  await expect(culture.getByLabel('Community', { exact: true })).toHaveValue('portland');
  // The description, then a line under an age group, each by keyboard (A41).
  await tabTo(culture.getByLabel('About Portland, Oregon'));
  await page.keyboard.type('Rain and bridges.');
  await tabTo(culture.getByLabel(/^New line for everyone/));
  await expect
    .poll(async () => (await invoke('community.notes.get', {})).notes.portland)
    .toBe('Rain and bridges.');
  await tabTo(culture.getByLabel(/^New line for ages 18 to 30/));
  await page.keyboard.type('Night markets');
  await page.keyboard.press('Enter');
  await expect(culture.locator('section[data-demographic="18-30"] .cu-line')).toHaveCount(1);

  await press(tab('Communities'), 'ArrowRight');
  await expect(tab('Eras')).toHaveAttribute('aria-selected', 'true');
  await expect(tab('Eras')).toBeFocused();
  const forties = page.getByTestId('eras-view').locator('li[data-era="ERA-2040"]');
  await tabTo(forties.getByLabel('End year'));
  await page.keyboard.press('Meta+a');
  await page.keyboard.type('2048');
  await page.keyboard.press('Enter');
  await expect
    .poll(
      async () =>
        (await invoke('entry.get', { collection: 'eraStates', id: 'ERA-2040' })).entry.endYear,
    )
    .toBe(2048);
  await invoke('entry.update', {
    collection: 'eraStates',
    id: 'ERA-2040',
    patch: { endYear: 2049 },
  });
  await press(tab('Eras'), 'Home');
  await expect(tab('Communities')).toHaveAttribute('aria-selected', 'true');

  await go('Place tree');
  await press(page.getByTestId('places-view').getByRole('button', { name: 'Edit Portland' }));
  await expect(editor()).toContainText('Portland');
  await go('Glossary table');
  await press(page.getByRole('button', { name: 'Edit 团圆' }));
  await expect(editor()).toContainText('团圆');
});

test('NF-2 SM-1 IP-1 the character page from the keyboard: the name fields, each text box, and the relatives line opens the tree', async () => {
  await go('Characters');
  await press(page.getByTestId('entry-list').getByRole('button', { name: /^Keyboard Person/ }));
  const p = page.getByTestId('character-page');
  await press(p.getByRole('button', { name: /^Name in Chinese characters/ }));
  await page.keyboard.type('键');
  await page.keyboard.press('Enter');
  await expect(p.getByTestId('char-chinese').locator('.zh-chars')).toHaveText('键');
  for (const [label, text] of [
    ['Description', 'Types fast.'],
    ['Backstory', 'Learned on a typewriter.'],
  ] as const) {
    await tabTo(p.getByLabel(label, { exact: true }));
    await page.keyboard.type(text);
  }
  await expect(editor().getByTestId('autosave')).toHaveText('Saved');
  const saved = await invoke('entry.list', { collection: 'characters', trash: 'exclude' });
  expect(saved.entries.find((e) => e.entry.title === 'Keyboard Person')?.entry).toMatchObject({
    names: { full: 'Keyboard Person', chinese: '键' },
    body: 'Types fast.',
    backstory: 'Learned on a typewriter.',
  });
  await tabTo(p.getByTestId('char-relatives'), 300, 'Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tree-view')).toBeVisible();
  await expect(page.getByTestId('tree-inspector').getByTestId('inspector-name')).toHaveText(
    'Keyboard Person',
  );
});

test('NF-2 SR-1 search from the rail box: type, Tab to a result, Enter opens it', async () => {
  await fromTop();
  await tabTo(page.getByRole('searchbox', { name: 'Search the bible' }));
  await page.keyboard.type('Meiling');
  const result = page
    .getByTestId('search-results')
    .getByRole('button', { name: /Zhou Meiling/ })
    .first();
  await press(result);
  await expect(editor()).toContainText('Zhou Meiling');
});

test('NF-2 BK-1 backups: Take a snapshot now adds a row', async () => {
  await go('Backups');
  const rows = page.getByTestId('snapshot-row');
  const before = await rows.count();
  await press(page.getByTestId('snapshot-take'));
  await expect(rows).toHaveCount(before + 1);
});

test('NF-2 ED-7 the review queue: a proposal is approved with the keyboard', async () => {
  await invoke('test.propose', {
    source: 'import',
    op: 'update',
    collection: 'characters',
    targetId: 'H3',
    data: { role: 'Salem, Oregon' },
  });
  await go('Review queue');
  const queue = page.getByTestId('review-queue');
  await press(queue.getByRole('button', { name: 'Approve' }).first());
  await expect(queue.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  const h3 = await invoke('entry.get', { collection: 'characters', id: 'H3' });
  expect(h3.entry.role).toBe('Salem, Oregon');
});

test('NF-2 ST-1 settings: the key, by keyboard', async () => {
  await go('Settings');
  const settings = page.getByTestId('settings-view');
  await tabTo(settings.getByTestId('claude-key-input'));
  await page.keyboard.type(KEY);
  await page.keyboard.press('Enter');
  await expect(settings.getByTestId('claude-key-status')).toContainText('sk-ant-…cdef');
  expect(await unreachable()).toEqual([]);
});

test('NF-2 AI-1 the Claude panel: Cmd+J, the disclosure, Cmd+Enter to ask, and Escape', async () => {
  await go('Questions');
  await page.keyboard.press('Meta+j');
  const panel = page.getByTestId('claude-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId('claude-input')).toBeFocused();
  await page.keyboard.type('How old is Margaret in 2040?');
  await tabTo(panel.getByTestId('claude-input'), 50, 'Shift+Tab');
  await page.keyboard.press('Meta+Enter');
  // AI-6, A57: the first question asks for consent in a sheet; Continue sends it.
  const disclosure = panel.getByTestId('claude-disclosure');
  await expect(disclosure.or(panel.getByTestId('claude-turn').last())).toBeVisible();
  if (await disclosure.isVisible()) {
    await press(disclosure.getByRole('button', { name: 'Continue' }));
    await expect(disclosure).toBeHidden();
  }
  const turn = panel.getByTestId('claude-turn').last();
  await expect(turn).toHaveAttribute('data-status', 'done');
  await expect(turn.getByTestId('claude-answer')).toContainText('In 2040 Margaret Hale is 82.');
  expect(await unreachable('[data-testid="claude-panel"]')).toEqual([]);
  // Escape closes the panel from inside it; the Tab walk above ended outside it.
  await tabTo(panel.getByTestId('claude-input'));
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
});

test('NF-2 TM-1 TM-4 the Story Time dialog: Cmd+T, the year box, the step buttons, and Escape', async () => {
  await go('Questions');
  await page.keyboard.press('Meta+t');
  const dialog = page.getByTestId('story-time-dialog');
  await expect(dialog).toBeVisible();
  await tabTo(dialog.getByTestId('time-year'));
  await page.keyboard.press('Meta+a');
  await page.keyboard.type('2041');
  await expect(dialog.getByTestId('time-states')).toContainText('Margaret Hale');
  await press(dialog.getByRole('button', { name: 'Forward 1 year' }));
  await expect(dialog.getByTestId('time-now')).toHaveText('2042');
  await expect(status()).toContainText('Story time 2042');
  // KB-2: the world for the year sits under the states; its event titles take focus too.
  await expect(dialog.getByTestId('time-era')).toContainText('2040 to 2049');
  await tabTo(
    dialog
      .getByTestId('time-events')
      .getByRole('button', { name: 'Grid batteries replace the last coal plant in Guangdong' }),
  );
  expect(await unreachable('[data-testid="story-time-dialog"]')).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('NF-2 ED-5 the delete confirm: Move to trash opens it, every control in it takes focus, and Keep it and Escape close it', async () => {
  await go('Characters');
  await press(
    page
      .getByTestId('entry-list')
      .getByRole('button', { name: /Daniel Hale/ })
      .first(),
  );
  await expect(editor()).toBeVisible();
  const tools = page.getByTestId('entry-tools');
  await press(tools.getByRole('button', { name: 'Move to trash' }));
  const dialog = tools.getByRole('dialog', { name: 'Move to trash' });
  await expect(dialog).toBeVisible();
  expect(await unreachable('[role="dialog"]')).toEqual([]);
  await press(dialog.getByRole('button', { name: 'Keep it' }));
  await expect(dialog).toBeHidden();
  await press(tools.getByRole('button', { name: 'Move to trash' }));
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  const h3 = await invoke('entry.get', { collection: 'characters', id: 'H3' });
  expect(h3.entry.deletedAt ?? null).toBeNull();
});

test('NF-2 ED-7 the review queue with a proposal diff open: every control takes focus, and Reject answers Enter', async () => {
  await invoke('test.propose', {
    source: 'import',
    op: 'update',
    collection: 'characters',
    targetId: 'H1',
    data: { role: 'Astoria, Oregon' },
  });
  await go('Review queue');
  const queue = page.getByTestId('review-queue');
  await expect(queue.getByTestId('proposal-diff')).toContainText('Astoria, Oregon');
  expect(await unreachable()).toEqual([]);
  await press(queue.getByRole('button', { name: 'Reject' }).first());
  await expect(queue.getByTestId('proposal-diff')).toHaveCount(0);
});

test('NF-2 CC-1 CC-4 the alignment screen: run, Stop, Manuscript wins and its diff, Rewrite recommended, and Dismiss, all by keyboard', async () => {
  test.setTimeout(300_000);
  // A launch whose recorded Claude streams slowly, so Stop can be reached while a run is going.
  await app.close();
  ({ app, page } = await launch(db, {
    NOVEL_COMPANION_TEST_ANTHROPIC_KEY: KEY,
    NOVEL_COMPANION_TEST_CLAUDE_STEP_DELAY_MS: '400',
  }));
  invoke = invokeVia(page);
  await invoke('bible.open', { slug: SLUG });
  // The M7 supplement gives the chapters their manuscript text, which the recorded check reads.
  const supplement = readSupplement();
  for (const c of ['moments']) {
    const docs = supplement.entries[c]!.filter((d) => !d.deletedAt);
    await seedFixture(
      invoke,
      docs.map((d) => ({ collection: c as never, data: strip(d) })),
    );
  }
  for (const [id, patch] of Object.entries(supplement.patches.chapters ?? {})) {
    await invoke('entry.update', { collection: 'chapters', id, patch });
  }
  await invoke('bible.open', { slug: SLUG });
  await expect(page.getByTestId('rail')).toBeVisible();

  await go('Continuity checker');
  const view = page.getByTestId('alignment-view');
  const run = view.getByTestId('alignment-run');
  const stop = view.getByTestId('alignment-stop');
  const status = view.getByTestId('alignment-status');
  const acknowledge = async () => {
    const ok = page.getByTestId('claude-acknowledge');
    if (await ok.isVisible().catch(() => false)) await press(ok);
  };

  // Run, then Stop while Claude is reading.
  await press(run);
  await expect(
    page.getByTestId('claude-acknowledge').or(status.filter({ hasText: 'Claude is reading' })),
  ).toBeVisible({ timeout: 30_000 });
  await acknowledge();
  await expect(status).toContainText('Claude is reading', { timeout: 30_000 });
  await press(stop);
  await expect(status).toContainText('Stopped.', { timeout: 30_000 });

  // Run to the end; then every control on the screen, findings and actions included, takes focus.
  await press(run);
  await acknowledge();
  await expect(status).toContainText('Done.', { timeout: 120_000 });
  const finding = (check: string) => view.locator(`[data-testid="finding"][data-check="${check}"]`);
  await expect(finding('age')).toBeVisible();
  expect(await unreachable('[data-testid="alignment-view"]')).toEqual([]);

  // The change set shows as a diff; "Chapter is right" applies it from the keyboard.
  await expect(finding('age').getByTestId('finding-diff')).toBeVisible();
  await press(finding('age').getByTestId('finding-apply'));
  await expect(finding('age')).toHaveAttribute('data-state', 'manuscriptWins');

  await press(finding('place').getByRole('button', { name: 'Bible is right: add a rewrite task' }));
  await expect(view.getByTestId('rewrite-task')).toHaveCount(1);

  const structural = view.getByTestId('structural-findings').getByTestId('finding');
  const before = await structural.count();
  expect(before).toBeGreaterThan(0);
  await press(structural.first().getByRole('button', { name: 'Dismiss' }));
  await expect(structural).toHaveCount(before - 1);
  expect(await unreachable('[data-testid="alignment-view"]')).toEqual([]);
});

test('DS-7 Undo and Redo on the status bar and in the Edit menu undo one step each, never two', async () => {
  await go('Characters');
  const list = page.getByTestId('entry-list');
  const row = (name: string) => list.getByRole('button', { name: new RegExp(name) });
  const add = page.getByTestId('find-or-add');
  // Two changes, each one step: two characters made from the find-or-add box.
  for (const name of ['Ada Sittings', 'Bram Sittings']) {
    await tabTo(add);
    await page.keyboard.type(name);
    await page.keyboard.press('Enter');
    await expect(row(name)).toBeVisible();
  }
  await fromTop();
  // This sitting lists them newest first; nothing is undone yet.
  const sitting = status().getByTestId('top-changes');
  await expect(sitting).toHaveText('This sitting');
  const history = await changes(page);
  await expect(page.getByTestId('changes-popover').getByRole('heading')).toHaveText('This sitting');
  await expect(history.locator('li').first()).toContainText('Bram Sittings');
  await expect(history.locator('li.redo')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await fromTop();
  const undone = async () => (await changes(page)).locator('li.redo');

  // Cmd+Z once is one step: Bram goes, Ada stays.
  await page.keyboard.press('Meta+z');
  await expect(row('Bram Sittings')).toHaveCount(0);
  await expect(row('Ada Sittings')).toBeVisible();
  await expect(await undone()).toHaveCount(1);

  // The status bar's Undo is one more step.
  await status().getByTestId('top-undo').click();
  await expect(row('Ada Sittings')).toHaveCount(0);
  await expect(await undone()).toHaveCount(2);
  await page.keyboard.press('Escape');

  // The Edit menu holds Undo and Redo on Cmd+Z and Shift+Cmd+Z, then cut, copy, paste and select all.
  const edit = await app.evaluate(({ Menu }) => {
    const menu = Menu.getApplicationMenu();
    const items = menu?.items.find((i) => i.label === 'Edit')?.submenu?.items ?? [];
    return items.map((i) => ({ id: i.id, label: i.label, role: i.role, key: i.accelerator }));
  });
  expect(edit.filter((i) => i.label !== '').map((i) => (i.role ?? i.label).toLowerCase())).toEqual([
    'undo',
    'redo',
    'cut',
    'copy',
    'paste',
    'selectall',
  ]);
  expect(edit.slice(0, 2).map((i) => i.key)).toEqual(['CmdOrCtrl+Z', 'Shift+CmdOrCtrl+Z']);
  // The keys are shown, not registered: index.ts is the one key path. The File menu keeps Cmd W.
  const menus = await app.evaluate(({ Menu }) => {
    const menu = Menu.getApplicationMenu();
    const edit = menu?.items.find((i) => i.label === 'Edit')?.submenu?.items ?? [];
    return {
      top: menu?.items.map((i) => (i.role ?? i.label).toLowerCase()) ?? [],
      registered: edit.slice(0, 2).map((i) => i.registerAccelerator),
    };
  });
  expect(menus.top).toEqual(['appmenu', 'filemenu', 'edit', 'viewmenu', 'windowmenu', 'help']);
  expect(menus.registered).toEqual([false, false]);
  const menuItem = (id: string) =>
    app.evaluate(({ Menu }, itemId) => {
      Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click();
    }, id);

  // Redo from the menu brings Ada back, one step.
  await menuItem('app-redo');
  await expect(row('Ada Sittings')).toBeVisible();
  await expect(row('Bram Sittings')).toHaveCount(0);
  await expect(await undone()).toHaveCount(1);
  await page.keyboard.press('Escape');
  // Undo from the menu takes her again, one step.
  await menuItem('app-undo');
  await expect(row('Ada Sittings')).toHaveCount(0);
  await expect(await undone()).toHaveCount(2);
  await page.keyboard.press('Escape');
  // Shift+Cmd+Z once redoes one step, then the status bar's Redo one more.
  await fromTop();
  await page.keyboard.press('Shift+Meta+z');
  await expect(row('Ada Sittings')).toBeVisible();
  await expect(row('Bram Sittings')).toHaveCount(0);
  await expect(await undone()).toHaveCount(1);
  await status().getByTestId('top-redo').click();
  await expect(row('Bram Sittings')).toBeVisible();
  await expect(await undone()).toHaveCount(0);
});
