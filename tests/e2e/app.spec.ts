import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { HIDDEN_ENV, RAIL_SCREENS, fileDb, rail } from './helpers';
import { RAIL_SCREENS as SCREENS, railName } from '../../src/shared/imprints';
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
  await expect(page.getByTestId('no-bibles')).toHaveText('No bibles yet');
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
