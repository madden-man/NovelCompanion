import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { HIDDEN_ENV, RAIL_SCREENS, fileDb, rail } from './helpers';
import { IMPRINT_INFO, RAIL_SCREENS as SCREENS, railName } from '../../src/shared/imprints';
import type { Imprint } from '../../src/shared/imprints';

const ROOT = join(import.meta.dirname, '../..');

let app: ElectronApplication;
let page: Page;
// Its own data folder, never the real one, so parallel files never share it. A57: kept across
// relaunches in this file, so the bible used last opens again.
const userData = mkdtempSync(join(tmpdir(), 'nc-e2e-app-'));

test.describe.configure({ mode: 'serial' });

async function start(): Promise<void> {
  // This file's database on the run's local MongoDB replica set (the write path
  // uses transactions), so the app never reads the keychain or reaches Atlas.
  const db = fileDb();
  app = await electron.launch({
    args: [ROOT],
    env: {
      ...process.env,
      NOVEL_COMPANION_TEST_MONGODB_URI: db.uri,
      NOVEL_COMPANION_TEST_DB_NAME: db.name,
      NOVEL_COMPANION_USER_DATA: userData,
      ...HIDDEN_ENV,
    },
  });
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
}

test.beforeAll(start);

test.afterAll(async () => {
  await app?.close();
});

test('ARCH-1 the app launches with the window title "Novel Companion"', async () => {
  await expect(page).toHaveTitle('Novel Companion');
  const nativeTitle = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.getTitle(),
  );
  expect(nativeTitle).toBe('Novel Companion');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Novel Companion');
});

test('ARCH-1 the renderer is sandboxed with no Node integration', async () => {
  const prefs = await app.evaluate(({ BrowserWindow }) => {
    // getLastWebPreferences exists at runtime but is missing from Electron's typings.
    const wc = BrowserWindow.getAllWindows()[0]?.webContents as unknown as {
      getLastWebPreferences(): Record<string, unknown> | null;
    };
    const p = wc.getLastWebPreferences();
    return {
      nodeIntegration: p?.nodeIntegration,
      contextIsolation: p?.contextIsolation,
      sandbox: p?.sandbox,
    };
  });
  expect(prefs).toEqual({ nodeIntegration: false, contextIsolation: true, sandbox: true });
  const globals = await page.evaluate(() => ({
    require: typeof (window as unknown as { require?: unknown }).require,
    process: typeof (window as unknown as { process?: unknown }).process,
    module: typeof (window as unknown as { module?: unknown }).module,
    api: Object.keys(window.api).sort(),
  }));
  expect(globals).toEqual({
    require: 'undefined',
    process: 'undefined',
    module: 'undefined',
    api: ['invoke', 'on'],
  });
});

test('ARCH-1 the Content-Security-Policy forbids remote scripts and remote connections', async () => {
  const csp = await page
    .locator('meta[http-equiv="Content-Security-Policy"]')
    .getAttribute('content');
  expect(csp).toContain("script-src 'self'");
  expect(csp).toContain("connect-src 'self'");
  expect(csp).toContain("default-src 'self'");
  const fetched = await page.evaluate(async () => {
    try {
      await fetch('https://example.com/');
      return 'reached the network';
    } catch {
      return 'blocked';
    }
  });
  expect(fetched).toBe('blocked');
  const scriptLoaded = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const s = document.createElement('script');
        s.src = 'https://example.com/remote.js';
        s.onload = () => resolve('loaded');
        s.onerror = () => resolve('blocked');
        document.head.appendChild(s);
      }),
  );
  expect(scriptLoaded).toBe('blocked');
});

test('ARCH-1 app.ping round-trips through window.api', async () => {
  const reply = await page.evaluate(() =>
    window.api.invoke('app.ping', { message: 'hello from the renderer' }),
  );
  expect(reply.message).toBe('hello from the renderer');
  expect(Number.isNaN(Date.parse(reply.receivedAt))).toBe(false);
});

test('ARCH-1 window.api rejects a request that fails the contract', async () => {
  const outcome = await page.evaluate(async () => {
    try {
      await window.api.invoke('app.ping', { message: 42 } as never);
      return 'accepted';
    } catch (e) {
      return String(e);
    }
  });
  expect(outcome).toMatch(/not valid/);
});

test('ARCH-8 bible.list returns the bibles in the registry and the window shows "No bibles yet"', async () => {
  const list = await page.evaluate(() => window.api.invoke('bible.list', {}));
  expect(list).toEqual({ connection: 'connected', bibles: [] });
  await expect(page.getByTestId('no-bibles')).toHaveText('No bibles yet.');
});

test('EX-10 the empty shelf says there are no bibles yet, with New bible beside it that takes you to the name', async () => {
  const empty = page.getByTestId('no-bibles');
  await expect(empty).toHaveText('No bibles yet.');
  const make = page.getByRole('button', { name: 'New bible', exact: true });
  await expect(make).toHaveClass(/primary/);
  // Beside the sentence: one row, the button to its right.
  const [line, button] = [await empty.boundingBox(), await make.boundingBox()];
  expect(Math.abs(line!.y + line!.height / 2 - (button!.y + button!.height / 2))).toBeLessThan(12);
  expect(button!.x).toBeGreaterThan(line!.x + line!.width - 1);
  await make.click();
  await expect(page.getByLabel('Name')).toBeFocused();
});

test('ARCH-1 window.api refuses to open a link to a host that is not allowlisted', async () => {
  const reply = await page.evaluate(() =>
    window.api.invoke('app.openExternal', { url: 'https://example.com/' }),
  );
  expect(reply).toEqual({
    ok: false,
    message: expect.stringMatching(/does not open links to example\.com/),
  });
});

test('ARCH-8 a bible created through window.api appears in bible.list and in the window', async () => {
  const created = await page.evaluate(() =>
    window.api.invoke('bible.create', { slug: 'tide-lines', name: 'Tide Lines' }),
  );
  expect(created).toEqual({ bible: { id: 'tide-lines', name: 'Tide Lines' } });
  const list = await page.evaluate(() => window.api.invoke('bible.list', {}));
  expect(list).toEqual({
    connection: 'connected',
    bibles: [{ id: 'tide-lines', name: 'Tide Lines', imprint: 'saga' }],
  });
  await expect(page.getByTestId('bible-list')).toContainText('Tide Lines');
  expect(await page.evaluate(() => window.api.invoke('bible.current', {}))).toEqual({
    bible: null,
  });
});

test('ARCH-8 creating a bible with a bad or duplicate ID fails with a plain message', async () => {
  const bad = await page.evaluate(async () => {
    try {
      await window.api.invoke('bible.create', { slug: 'Bad.ID', name: 'Bad' });
      return 'accepted';
    } catch (e) {
      return String(e);
    }
  });
  expect(bad).toMatch(/not valid/);
  const dupe = await page.evaluate(async () => {
    try {
      await window.api.invoke('bible.create', { slug: 'tide-lines', name: 'Again' });
      return 'accepted';
    } catch (e) {
      return String(e);
    }
  });
  expect(dupe).toMatch(/already exists/);
});

test('ARCH-8 opening a bible makes it current and shows its name in the window', async () => {
  const opened = await page.evaluate(() => window.api.invoke('bible.open', { slug: 'tide-lines' }));
  expect(opened).toEqual({ bible: { id: 'tide-lines', name: 'Tide Lines' } });
  expect(await page.evaluate(() => window.api.invoke('bible.current', {}))).toEqual({
    bible: { id: 'tide-lines', name: 'Tide Lines' },
  });
  await expect(page.getByTestId('current-bible')).toHaveText('Tide Lines');
});

test('ARCH-8 a second bible made with the New bible form can be switched to', async () => {
  // With a bible open, the bible list and the New bible form live under Bibles in the rail.
  await rail(page, 'Bibles').click();
  // A57: there is no ID to type and no rule about one; the ID comes from the name.
  await expect(page.getByLabel('ID', { exact: true })).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('The ID names the bible');
  await page.getByLabel('Name').fill('East Winds');
  await page.getByRole('button', { name: 'Create bible' }).click();
  await expect(page.getByTestId('bible-list')).toContainText('East Winds');
  const list = await page.evaluate(() => window.api.invoke('bible.list', {}));
  expect(list.bibles.map((b) => b.id)).toEqual(['east-winds', 'tide-lines']);

  await page.getByRole('button', { name: 'Open East Winds' }).click();
  await expect(page.getByTestId('current-bible')).toHaveText('East Winds');
  expect(await page.evaluate(() => window.api.invoke('bible.current', {}))).toEqual({
    bible: { id: 'east-winds', name: 'East Winds' },
  });

  await rail(page, 'Bibles').click();
  await page.getByRole('button', { name: 'Open Tide Lines' }).click();
  await expect(page.getByTestId('current-bible')).toHaveText('Tide Lines');
  expect(await page.evaluate(() => window.api.invoke('bible.current', {}))).toEqual({
    bible: { id: 'tide-lines', name: 'Tide Lines' },
  });
});

test('ARCH-8 opening a bible that is not registered fails plainly and keeps the current one', async () => {
  const outcome = await page.evaluate(async () => {
    try {
      await window.api.invoke('bible.open', { slug: 'missing' });
      return 'opened';
    } catch (e) {
      return String(e);
    }
  });
  expect(outcome).toMatch(/There is no bible with the ID "missing"/);
  expect(await page.evaluate(() => window.api.invoke('bible.current', {}))).toEqual({
    bible: { id: 'tide-lines', name: 'Tide Lines' },
  });
});

test('IP-13 the App menu lists every section under All sections; each opens its list, where New makes an entry and a row renames in place', async () => {
  const { ENTRY_COLLECTIONS, collectionInfo } = await import('../../src/shared/schema');
  await expect(page.getByTestId('current-bible')).toHaveText('Tide Lines');
  const nav = page.getByRole('navigation', { name: 'Sections' });
  const button = nav.getByTestId('app-menu-button');
  await button.click();
  const group = nav.getByRole('group', { name: 'All sections' });
  // A50: moments have one door, Backstory, so they have no list here.
  const listed = ENTRY_COLLECTIONS.filter((c) => c !== 'moments');
  await expect(group.getByRole('menuitem')).toHaveText(listed.map((c) => collectionInfo[c].plural));
  // Every section opens its own list.
  for (const c of listed) {
    if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
    await group.getByRole('menuitem', { name: collectionInfo[c].plural, exact: true }).click();
    await expect(
      page.getByRole('heading', { name: collectionInfo[c].plural, level: 2 }),
    ).toBeVisible();
    await expect(
      nav.getByRole('group', { name: 'All sections', includeHidden: true }).getByRole('menuitem', {
        name: collectionInfo[c].plural,
        exact: true,
        includeHidden: true,
      }),
    ).toHaveAttribute('aria-current', 'page');
  }
  // From the keyboard: Enter on the App button opens the menu, Enter on an item opens its list.
  await button.focus();
  await page.keyboard.press('Enter');
  await group.getByRole('menuitem', { name: 'Open questions', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Open questions', level: 2 })).toBeVisible();
  // New makes one.
  await page.getByRole('button', { name: 'New open question' }).click();
  const form = page.getByTestId('new-entry');
  await form.locator('[data-field="title"] input').fill('Who keeps the harbor log?');
  await form.getByRole('button', { name: 'Create open question' }).click();
  const list = page.getByTestId('entry-list');
  const row = list.getByRole('button', { name: /Who keeps the harbor log\?/ });
  await expect(row).toBeVisible();
  // The row renames in place: F2 opens its title as a field, Enter saves.
  await row.focus();
  await page.keyboard.press('F2');
  const rename = list.getByTestId('row-rename');
  await rename.locator('input').fill('Who keeps the tide log?');
  await rename.locator('input').press('Enter');
  await expect(list.getByRole('button', { name: /Who keeps the tide log\?/ })).toBeVisible();
  const stored = await page.evaluate(() =>
    window.api.invoke('entry.list', { collection: 'openQuestions', trash: 'exclude' }),
  );
  expect(stored.entries.map((e) => e.entry.title)).toContain('Who keeps the tide log?');
  // A double-click renames too, here a place.
  await button.click();
  await group.getByRole('menuitem', { name: 'Places', exact: true }).click();
  await page.getByRole('button', { name: 'New place' }).click();
  await page.getByTestId('new-entry').locator('[data-field="title"] input').fill('Pier Nine');
  await page.getByTestId('new-entry').getByRole('button', { name: 'Create place' }).click();
  await list.getByRole('button', { name: /Pier Nine/ }).dblclick();
  await rename.locator('input').fill('Pier Ten');
  await rename.locator('input').press('Enter');
  await expect(list.getByRole('button', { name: /Pier Ten/ })).toBeVisible();
});

test('A57 the bible name in the header switches bibles and makes a new one from a name, by keyboard', async () => {
  const button = page.getByTestId('bible-menu-button');
  await expect(button.getByTestId('current-bible')).toHaveText('Tide Lines');
  // Enter opens it on the open bible; ArrowDown moves to the next one; Enter opens that.
  await button.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByTestId('bible-menu');
  await expect(menu.getByRole('button', { name: 'Tide Lines' })).toBeFocused();
  await expect(menu.getByRole('button', { name: 'Tide Lines' })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await page.keyboard.press('ArrowUp');
  await expect(menu.getByRole('button', { name: 'East Winds' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('current-bible')).toHaveText('East Winds');
  await expect(menu).toHaveCount(0);
  await expect(button).toBeFocused();
  // Escape closes it and gives the focus back.
  await page.keyboard.press('ArrowDown');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(button).toBeFocused();

  // A name typed in its last row makes a bible and opens it; a taken ID gets a number.
  await page.keyboard.press('Enter');
  await menu.getByTestId('bible-menu-new').fill('Tide Lines');
  await page.keyboard.press('Enter');
  // Making a bible writes its defaults and opens it; give it time on a busy machine.
  await expect(menu).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId('rail')).toBeVisible();
  expect(await page.evaluate(() => window.api.invoke('bible.current', {}))).toEqual({
    bible: { id: 'tide-lines-2', name: 'Tide Lines' },
  });
  // A name with no letters the ID can use still makes one.
  await button.click();
  await menu.getByTestId('bible-menu-new').fill('东风');
  await menu.getByRole('button', { name: 'Create and open' }).click();
  await expect(page.getByTestId('current-bible')).toHaveText('东风', { timeout: 30_000 });
  expect((await page.evaluate(() => window.api.invoke('bible.current', {}))).bible?.id).toBe(
    'bible',
  );
  // Clicking away closes it.
  await button.click();
  await expect(menu).toBeVisible();
  await page.getByRole('heading', { level: 1 }).click();
  await expect(menu).toHaveCount(0);
  await button.click();
  await menu.getByRole('button', { name: 'Tide Lines' }).first().click();
  await expect(page.getByTestId('current-bible')).toHaveText('Tide Lines');
});

test('A57 a relaunch with the same data folder opens the bible used last', async () => {
  const before = await page.evaluate(() => window.api.invoke('bible.current', {}));
  expect(before.bible?.id).toBe('tide-lines');
  await app.close();
  await start();
  await expect(page.getByTestId('rail')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('current-bible')).toHaveText('Tide Lines');
  expect(await page.evaluate(() => window.api.invoke('bible.current', {}))).toEqual(before);
  await expect(page.getByTestId('no-bibles')).toHaveCount(0);
});

test('DS-9 a bible opens on the Desk', async () => {
  // The relaunch above opened Tide Lines; its first screen is the Desk, first in the rail.
  const main = page.getByTestId('rail-main');
  await expect(main.getByRole('button').first()).toHaveText('Desk');
  await expect(rail(page, 'Desk')).toHaveAttribute('aria-current', 'page');
  await expect(main.locator('[aria-current="page"]')).toHaveCount(1);
  await expect(page.getByTestId('relevant-view')).toBeVisible();
  // Switching bibles opens the other one on the Desk too, from any screen.
  await rail(page, 'Characters').click();
  await expect(rail(page, 'Characters')).toHaveAttribute('aria-current', 'page');
  await page.getByTestId('bible-menu-button').click();
  await page.getByTestId('bible-menu').getByRole('button', { name: 'East Winds' }).click();
  await expect(page.getByTestId('current-bible')).toHaveText('East Winds');
  await expect(rail(page, 'Desk')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('relevant-view')).toBeVisible();
  await page.getByTestId('bible-menu-button').click();
  await page.getByTestId('bible-menu').getByRole('button', { name: 'Tide Lines' }).first().click();
  await expect(page.getByTestId('current-bible')).toHaveText('Tide Lines');
  await expect(rail(page, 'Desk')).toHaveAttribute('aria-current', 'page');
});

test('DS-5 the rail wears the fantasy vocabulary and Plain names puts the saga names back', async () => {
  const main = page.getByTestId('rail-main');
  const names = (imprint: Imprint, plain = false) =>
    SCREENS.map((s) => railName(s, imprint, plain));
  // Saga, the default: the Family saga names, Desk first; Continuity checker is Continuity.
  await expect(page.locator('html')).toHaveAttribute('data-imprint', 'saga');
  await expect(main.getByRole('button')).toHaveText([...RAIL_SCREENS]);
  await expect(main.getByRole('button', { name: 'Continuity checker' })).toHaveCount(0);
  // Fantasy, picked under Settings, Appearance.
  await rail(page, 'Settings').click();
  const imprints = page.getByTestId('imprint-settings');
  await imprints.getByTestId('imprint-fantasy').check();
  await expect(page.locator('html')).toHaveAttribute('data-imprint', 'fantasy');
  await expect(main.getByRole('button')).toHaveText(names('fantasy'));
  await expect(main.getByRole('button')).toHaveText([
    'Desk',
    'Characters',
    'Houses',
    'Outline',
    'Chronicle',
    'Backstory',
    'Continuity',
    'Questions',
    'Peoples and places',
    'Lexicon',
  ]);
  // A renamed item keeps its screen, and the screen title follows the rail name.
  await rail(page, 'Family tree').click();
  await expect(main.getByRole('button', { name: 'Houses', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByTestId('tree-view').getByRole('region', { name: 'Houses' })).toBeVisible();
  await rail(page, 'World events').click();
  await expect(page.getByTestId('world-grid')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Chronicle', level: 2 })).toBeVisible();
  await rail(page, 'Cultural data').click();
  await expect(page.getByRole('heading', { name: 'Peoples and places', level: 2 })).toBeVisible();
  await rail(page, 'Writing tools').click();
  await expect(page.getByRole('heading', { name: 'Lexicon', level: 2 })).toBeVisible();
  // Poetry renames the most; Characters becomes Voices and its list title follows.
  await rail(page, 'Settings').click();
  await imprints.getByTestId('imprint-poetry').check();
  await expect(page.locator('html')).toHaveAttribute('data-imprint', 'poetry');
  await expect(main.getByRole('button')).toHaveText(names('poetry'));
  await rail(page, 'Characters').click();
  await expect(main.getByRole('button', { name: 'Voices', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.locator('#list-title')).toHaveText('Voices');
  await rail(page, 'Outline').click();
  await expect(page.getByRole('heading', { name: 'Manuscript', level: 2 })).toBeVisible();
  await rail(page, 'Backstory').click();
  await expect(page.getByRole('heading', { name: 'Before', level: 2 })).toBeVisible();
  // Plain names shows the saga names in any imprint, and the titles follow.
  await rail(page, 'Settings').click();
  const plain = imprints.getByRole('checkbox', { name: 'Plain names' });
  await plain.check();
  await expect(main.getByRole('button')).toHaveText([...RAIL_SCREENS]);
  await expect(page.locator('html')).toHaveAttribute('data-imprint', 'poetry');
  await rail(page, 'Backstory').click();
  await expect(page.getByRole('heading', { name: 'Backstory', level: 2 })).toBeVisible();
  await rail(page, 'Settings').click();
  await plain.uncheck();
  await expect(main.getByRole('button')).toHaveText(names('poetry'));
  // Back to saga for the rest of the file.
  await imprints.getByTestId('imprint-saga').check();
  await expect(page.locator('html')).toHaveAttribute('data-imprint', 'saga');
  await expect(main.getByRole('button')).toHaveText([...RAIL_SCREENS]);
});

test('A57 when the bible used last is gone, the app starts on the bibles with no instructions', async () => {
  await app.close();
  writeFileSync(join(userData, 'last-bible.json'), JSON.stringify({ bible: 'gone-bible' }));
  await start();
  await expect(page.getByTestId('bible-list')).toContainText('Tide Lines', { timeout: 30_000 });
  expect(await page.evaluate(() => window.api.invoke('bible.current', {}))).toEqual({
    bible: null,
  });
  await expect(page.getByTestId('bible-menu-button')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'New bible' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Choose a bible');
  await expect(page.locator('body')).not.toContainText('The ID names the bible');
  // It is forgotten, so the next launch starts here too until a bible opens.
  expect(JSON.parse(readFileSync(join(userData, 'last-bible.json'), 'utf8'))).toEqual({
    bible: null,
  });
  await page.getByRole('button', { name: 'Open East Winds' }).click();
  await expect(page.getByTestId('current-bible')).toHaveText('East Winds');
});

/** Main's `bible.open` handler held until `releaseOpens`, counting every call that reaches it. */
async function holdOpens(): Promise<void> {
  await app.evaluate(({ ipcMain }) => {
    const handlers = (
      ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> }
    )._invokeHandlers;
    const channel = 'nc:bible.open';
    const original = handlers.get(channel)!;
    const seen = globalThis as { opens?: number; waiting?: (() => void)[] | null };
    seen.opens = 0;
    seen.waiting = [];
    handlers.set(channel, async (...args: unknown[]) => {
      seen.opens! += 1;
      if (seen.waiting) await new Promise<void>((r) => seen.waiting!.push(r));
      return original(...args);
    });
    (globalThis as { restoreOpen?: () => void }).restoreOpen = () =>
      handlers.set(channel, original);
  });
}
const opensSeen = () => app.evaluate(() => (globalThis as { opens?: number }).opens ?? 0);
const releaseOpens = () =>
  app.evaluate(() => {
    const seen = globalThis as { waiting?: (() => void)[] | null; restoreOpen?: () => void };
    const waiting = seen.waiting ?? [];
    seen.waiting = null;
    for (const go of waiting) go();
  });
const restoreOpens = () =>
  app.evaluate(() => (globalThis as { restoreOpen?: () => void }).restoreOpen?.());

test('EX-10 the switcher opens a bible from a card and the open is single-flight', async () => {
  await expect(page.getByTestId('current-bible')).toHaveText('East Winds');
  const list = await page.evaluate(() => window.api.invoke('bible.list', {}));
  const button = page.getByTestId('bible-menu-button');
  const menu = page.getByTestId('bible-menu');
  await button.click();
  // One card per bible, each in its own imprint, the name only, no ID.
  const cards = menu.getByTestId('shelf-card');
  await expect(cards).toHaveCount(list.bibles.length);
  for (const [i, b] of list.bibles.entries()) {
    await expect(cards.nth(i)).toHaveAttribute('data-imprint', b.imprint);
    await expect(cards.nth(i).getByRole('button')).toHaveAccessibleName(b.name);
  }
  await expect(menu.locator('.shelf-card-room')).toHaveCount(0);
  for (const b of list.bibles) await expect(menu).not.toContainText(b.id);
  await expect(menu.getByRole('button', { name: 'East Winds' })).toHaveAttribute(
    'aria-current',
    'true',
  );

  // The open is held in main; while it runs, nothing else can start one.
  await holdOpens();
  try {
    await menu.getByRole('button', { name: 'Tide Lines', exact: true }).first().click();
    await expect(menu).toHaveCount(0);
    await expect(button).toHaveAttribute('aria-busy', 'true');
    await button.click();
    for (const card of await menu.getByTestId('shelf-card').getByRole('button').all()) {
      await expect(card).toBeDisabled();
    }
    await button.click();
    await expect(menu).toHaveCount(0);
    // The chooser under Bibles waits too: every card is disabled, the others busy.
    await rail(page, 'Bibles').click();
    const shelf = page.getByTestId('bible-list').getByTestId('shelf-card').getByRole('button');
    await expect(shelf).toHaveCount(list.bibles.length);
    for (const card of await shelf.all()) await expect(card).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Open Tide Lines' }).first()).toHaveAttribute(
      'aria-busy',
      'true',
    );
  } finally {
    await releaseOpens();
  }
  // Counted until the open has landed, so a stray second request would have arrived by now.
  await expect(page.getByTestId('current-bible')).toHaveText('Tide Lines');
  expect(await opensSeen()).toBe(1);
  await restoreOpens();
  expect((await page.evaluate(() => window.api.invoke('bible.current', {}))).bible?.id).toBe(
    'tide-lines',
  );
  await expect(button).toHaveAttribute('aria-busy', 'false');
});

test("EX-10 the chooser is a shelf of cards, each dressed in its bible's imprint, none printing an ID", async () => {
  // Tide Lines is open: make it a poetry bible; East Winds stays a family saga.
  await page.evaluate(() => window.api.invoke('settings.set', { imprint: 'poetry' }));
  // Start on the chooser, with no bible open.
  await app.close();
  writeFileSync(join(userData, 'last-bible.json'), JSON.stringify({ bible: 'gone-bible' }));
  await start();
  const shelf = page.getByTestId('bible-list');
  await expect(shelf).toContainText('Tide Lines', { timeout: 30_000 });
  await expect(page.locator('html')).not.toHaveAttribute('data-imprint', /./);
  // The mark stays where the header has it.
  await expect(page.getByTestId('app-mark')).toBeVisible();
  const list = await page.evaluate(() => window.api.invoke('bible.list', {}));
  expect(list.bibles.find((b) => b.id === 'tide-lines')?.imprint).toBe('poetry');
  expect(list.bibles.find((b) => b.id === 'east-winds')?.imprint).toBe('saga');

  const cards = shelf.getByTestId('shelf-card');
  await expect(cards).toHaveCount(list.bibles.length);
  const looks = await cards.evaluateAll((all) =>
    all.map((card) => {
      const name = card.querySelector('.shelf-card-name')!;
      const room = card.querySelector('.shelf-card-room');
      const c = getComputedStyle(card);
      return {
        tag: card.tagName,
        imprint: card.getAttribute('data-imprint'),
        name: name.textContent,
        nameFont: getComputedStyle(name).fontFamily,
        nameSize: getComputedStyle(name).fontSize,
        room: room?.textContent ?? null,
        roomColor: room ? getComputedStyle(room).color : null,
        accent: c.getPropertyValue('--accent').trim(),
        surface: c.getPropertyValue('--surface').trim(),
        background: c.backgroundColor,
        radius: c.borderTopLeftRadius,
        radiusLg: c.getPropertyValue('--radius-lg').trim(),
        buttons: card.querySelectorAll('button').length,
        codes: card.querySelectorAll('code').length,
      };
    }),
  );
  for (const [i, b] of list.bibles.entries()) {
    const look = looks[i]!;
    expect(look.tag).toBe('ARTICLE');
    expect(look.imprint).toBe(b.imprint);
    expect(look.name).toBe(b.name);
    expect(look.nameSize).toBe('56px');
    expect(look.room).toBe(IMPRINT_INFO[b.imprint].room);
    expect(look.radius).toBe(look.radiusLg);
    expect(look.buttons).toBe(1);
    expect(look.codes).toBe(0);
  }
  const saga = looks[list.bibles.findIndex((b) => b.id === 'east-winds')]!;
  const poetry = looks[list.bibles.findIndex((b) => b.id === 'tide-lines')]!;
  expect(saga.nameFont).toMatch(/Young Serif/);
  expect(poetry.nameFont).toMatch(/Instrument Serif/);
  expect(saga.nameFont).not.toBe(poetry.nameFont);
  expect(saga.accent).not.toBe(poetry.accent);
  expect(saga.surface).not.toBe(poetry.surface);
  expect(saga.background).not.toBe(poetry.background);
  // The room is a helper line: caption in ink-3 of the card's own theme.
  const ink3 = await shelf
    .getByTestId('shelf-card')
    .first()
    .evaluate((card) => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--ink-3)';
      card.appendChild(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    });
  expect(looks[0]!.roomColor).toBe(ink3);
  // No element prints a bible's ID.
  const text = await page.locator('body').innerText();
  for (const b of list.bibles.filter((x) => x.id !== 'bible')) expect(text).not.toContain(b.id);
  expect(text).not.toMatch(/\btide-lines-2\b|\beast-winds\b/);

  // The whole card is the Open control.
  const open = page.getByRole('button', { name: 'Open East Winds' });
  await expect(open).toHaveAttribute('aria-pressed', 'false');
  await open.click();
  await expect(page.getByTestId('current-bible')).toHaveText('East Winds');
  await rail(page, 'Bibles').click();
  await expect(page.getByRole('button', { name: 'Open now' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  // The open card is the current item, not a disabled control: full strength, and a click is a no-op.
  const now = page.getByRole('button', { name: 'Open now' });
  await expect(now).toBeEnabled();
  await expect(now).toHaveCSS('opacity', '1');
  const before = await page.evaluate(() => window.api.invoke('bible.current', {}));
  await now.click();
  await expect(page.getByTestId('bible-list')).toBeVisible();
  expect(await page.evaluate(() => window.api.invoke('bible.current', {}))).toEqual(before);
});

test('EX-10 two clicks on a chooser card in one tick open the bible once', async () => {
  // The chooser under Bibles, East Winds open; both clicks land before React draws the busy state.
  await rail(page, 'Bibles').click();
  const card = page.getByRole('button', { name: 'Open Tide Lines' }).first();
  await expect(card).toBeEnabled();
  await holdOpens();
  try {
    await card.evaluate((b: HTMLButtonElement) => {
      b.click();
      b.click();
    });
    await expect(page.getByTestId('bible-menu-button')).toHaveAttribute('aria-busy', 'true');
  } finally {
    await releaseOpens();
  }
  await expect(page.getByTestId('current-bible')).toHaveText('Tide Lines');
  expect(await opensSeen()).toBe(1);
  await restoreOpens();
});
