import { expect, test } from '@playwright/test';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import type { Invoke } from '../helpers/t5';
import { readFixture } from '../helpers/loadFixture';
import {
  APP_MENU_ITEMS,
  RAIL_SCREENS,
  fileDb,
  fillEditable,
  invokeVia,
  launch,
  rail,
  seedFixture,
} from './helpers';
import type { TestDb } from './helpers';

/**
 * SM-6 the nine-screen rail with the App menu at its foot (KB-1's five
 * screens and More are withdrawn by it); KB-2 the Story Time dialog as the
 * year view, with Compare and Lived through inside it; KB-8 the new parts by
 * keyboard. The TL-2, TL-5 and TL-7 rows that used to open the Year view and
 * Compare screens live here, on the dialog.
 */
let db: TestDb;
let app: ElectronApplication;
let page: Page;
let invoke: Invoke;
let bibleId: string;

const SLUG = 'year-fixture';
const fixture = readFixture();

test.describe.configure({ mode: 'serial' });

function strip(d: Record<string, unknown>): Record<string, unknown> {
  const { createdAt: _c, modifiedAt: _m, ...rest } = d;
  return rest;
}

test.beforeAll(async () => {
  db = fileDb();
  ({ app, page } = await launch(db));
  invoke = invokeVia(page);
  bibleId = (await invoke('bible.create', { slug: SLUG, name: 'Year fixture' })).bible.id;
  await invoke('bible.open', { slug: SLUG });
  await expect(page.getByTestId('workspace')).toBeVisible();
  // A new bible starts with default decades (WE-2); the fixture brings its own eras.
  const seeded = await invoke('entry.list', { collection: 'eraStates', trash: 'exclude' });
  for (const e of seeded.entries) {
    await invoke('entry.delete', { collection: 'eraStates', id: e.entry._id });
  }
  const order = ['customSections', ...Object.keys(fixture).filter((c) => c !== 'customSections')];
  for (const c of order) {
    if (c === 'lists' || !fixture[c]?.length) continue;
    await seedFixture(
      invoke,
      fixture[c]!.map((d) => ({ collection: c as never, data: strip(d) })),
    );
  }
});

test.afterAll(async () => {
  await app?.close();
});

const nav = () => page.getByRole('navigation', { name: 'Sections' });
const appButton = () => nav().getByTestId('app-menu-button');
const appMenu = () => nav().getByRole('menu');
const dialog = () => page.getByTestId('story-time-dialog');
const editor = () => page.getByTestId('editor');

async function closeDialog() {
  await page.keyboard.press('Escape');
  await expect(dialog()).toHaveCount(0);
}

const isFocused = (loc: Locator) =>
  loc.evaluate((el) => el === document.activeElement || el.contains(document.activeElement));

/** Press Tab until the control has focus; fail when it never does. Nothing is clicked. */
async function tabTo(loc: Locator, max = 300) {
  await expect(loc).toBeVisible();
  for (let i = 0; i < max; i++) {
    if (await isFocused(loc)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${String(loc)}`);
}

async function fromTop() {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

/** What each screen of the rail shows when it opens. */
const SCREEN_SHOWS: Record<(typeof RAIL_SCREENS)[number], () => Locator> = {
  Desk: () => page.getByTestId('relevant-view'),
  Characters: () => page.getByRole('heading', { name: 'Characters', level: 2 }),
  'Family tree': () => page.getByTestId('tree-view'),
  Outline: () => page.getByTestId('outline-view'),
  'World events': () => page.getByTestId('world-grid'),
  Backstory: () => page.getByTestId('backstory-view'),
  Continuity: () => page.getByTestId('continuity-view'),
  Questions: () => page.getByTestId('questions-view'),
  'Cultural data': () => page.getByTestId('cultural-data'),
  'Writing tools': () => page.getByTestId('writing-tools-screen'),
};

/** What each App menu item shows when it opens. */
const MENU_SHOWS: Record<(typeof APP_MENU_ITEMS)[number], () => Locator> = {
  'Search and filters': () => page.getByTestId('search-view'),
  'Review queue': () => page.getByTestId('review-queue'),
  'From the notebook': () => page.getByTestId('notebook-tray'),
  Backups: () => page.getByTestId('backups-view'),
  Lists: () => page.getByRole('heading', { name: 'Lists', level: 2 }),
  Trash: () => page.getByRole('heading', { name: 'Trash', level: 2 }),
  Bibles: () => page.getByTestId('bible-list'),
  Settings: () => page.getByTestId('settings-view'),
  'Place tree': () => page.getByTestId('places-view'),
  Romanization: () => page.getByTestId('romanization-view'),
  'Glossary table': () => page.getByTestId('glossary-table'),
};

test('SM-6 DS-9 the rail is the ten screens in order under the search box, with no More, and the app opens on the Desk', async () => {
  // DS-9: the app opens on the Desk (A53 opened on Characters).
  await expect(page.getByTestId('relevant-view')).toBeVisible();
  await expect(rail(page, 'Desk')).toHaveAttribute('aria-current', 'page');
  await expect(nav().getByTestId('rail-main').getByRole('button')).toHaveText([...RAIL_SCREENS]);
  // The search box sits above the nine.
  const search = nav().getByRole('searchbox', { name: 'Search the bible' });
  await expect(search).toBeVisible();
  expect(
    await search.evaluate(
      (a, b) => !!(a.compareDocumentPosition(b!) & Node.DOCUMENT_POSITION_FOLLOWING),
      await nav().getByTestId('rail-main').elementHandle(),
    ),
  ).toBe(true);
  // No More disclosure, and nothing remembered for it (KB-1 withdrawn).
  await expect(nav().locator('details')).toHaveCount(0);
  await expect(nav().getByText('More', { exact: true })).toHaveCount(0);
  expect(await page.evaluate((id) => localStorage.getItem(`nc.rail.more.${id}`), bibleId)).toBe(
    null,
  );
  // Only the nine and the App button are visible in the rail; the menu is closed.
  await expect(nav().getByRole('button')).toHaveText([...RAIL_SCREENS, 'App']);
  await expect(appButton()).toHaveAttribute('aria-expanded', 'false');
  await expect(appMenu()).toBeHidden();
  // The old screens and the raw section lists are gone from the rail.
  for (const gone of [
    'Timeline',
    'Entries',
    'Dashboard',
    'Manuscript',
    'Relevant to Session',
    'Start session',
    'Sessions',
    'Moments',
    'Chapters',
    'Open questions',
    'Culture by year',
  ]) {
    await expect(nav().getByRole('button', { name: gone, exact: true })).toHaveCount(0);
    // IP-13: the section lists are back as doors under the App menu's All sections, and only there.
    // A50: moments have one door, Backstory, so they have no list in the menu.
    const menuItems = nav().getByRole('menuitem', { name: gone, exact: true, includeHidden: true });
    await expect(menuItems).toHaveCount(['Chapters', 'Open questions'].includes(gone) ? 1 : 0);
  }
});

test('SM-6 each of the ten screens opens from its rail button', async () => {
  for (const screen of RAIL_SCREENS) {
    await rail(page, screen).click();
    await expect(rail(page, screen)).toHaveAttribute('aria-current', 'page');
    await expect(SCREEN_SHOWS[screen]()).toBeVisible();
  }
  // "Timeline" still names World events while the older specs are renamed.
  await rail(page, 'Timeline').click();
  await expect(rail(page, 'World events')).toHaveAttribute('aria-current', 'page');
  // A name the rail does not have fails at once, naming the valid ones, instead of timing out.
  expect(() => rail(page, 'Dashboard')).toThrow(
    /"Dashboard" is not in the rail\. The rail screens are Desk, Characters, Family tree, Outline, World events, Backstory, Continuity, Questions, Cultural data, Writing tools \("Timeline" still names World events\)/,
  );
});

test('SM-6 A56 the App menu holds the eight utilities (From the notebook among them) and the reference views, and each item opens its screen', async () => {
  await appButton().click();
  await expect(appButton()).toHaveAttribute('aria-expanded', 'true');
  await expect(appMenu()).toBeVisible();
  // IP-13: a third group, All sections, follows (app.spec.ts covers it).
  await expect(appMenu().getByRole('group')).toHaveCount(3);
  await expect(appMenu().getByRole('group', { name: 'Manage' }).getByRole('menuitem')).toHaveText(
    APP_MENU_ITEMS.slice(0, 8),
  );
  await expect(
    appMenu().getByRole('group', { name: 'Reference' }).getByRole('menuitem'),
  ).toHaveText(['Place tree', 'Romanization', 'Glossary table']);
  // Escape closes it.
  await page.keyboard.press('Escape');
  await expect(appMenu()).toBeHidden();
  await expect(appButton()).toBeFocused();
  for (const item of APP_MENU_ITEMS) {
    await rail(page, item).click();
    await expect(appMenu()).toBeHidden();
    await expect(MENU_SHOWS[item]()).toBeVisible();
    await expect(rail(page, item)).toHaveAttribute('aria-current', 'page');
  }
  // A click outside closes an open menu.
  await appButton().click();
  await expect(appMenu()).toBeVisible();
  await page.getByTestId('status-bar').click({ position: { x: 4, y: 4 } });
  await expect(appMenu()).toBeHidden();
});

test('SM-6 SR-1 a section list that left the rail opens from Search and filters, and search still opens any entry', async () => {
  await rail(page, 'Search and filters').click();
  const view = page.getByTestId('search-view');
  await expect(view.getByTestId('search-open-section')).toHaveCount(0);
  await view.getByLabel('Section').selectOption({ label: 'Chapters' });
  await view.getByTestId('search-open-section').click();
  await expect(page.getByRole('heading', { name: 'Chapters', level: 2 })).toBeVisible();
  await expect(page.getByTestId('entry-list').getByRole('button')).toHaveCount(
    fixture.chapters!.length,
  );
  // A place and a glossary term open from the rail search box (SR-1).
  const box = nav().getByRole('searchbox', { name: 'Search the bible' });
  await box.fill('Portland');
  await page
    .getByTestId('search-results')
    .getByRole('button', { name: /Portland/ })
    .first()
    .click();
  await expect(editor()).toContainText('Portland');
  await box.fill('团圆');
  await page.getByTestId('search-results').getByRole('button', { name: /团圆/ }).first().click();
  await expect(editor()).toContainText('团圆');
});

test('KB-2 the top bar year button opens the dialog: everyone first, then the era, the five-year strip, and the strands', async () => {
  await invoke('storyTime.set', { time: { year: 2045 } });
  const open = page.getByTestId('top-open-year');
  await expect(open).toHaveText('The forties');
  await expect(open).toHaveAccessibleName('Open the year, The forties');
  await open.click();
  await expect(dialog()).toBeVisible();
  await expect(dialog().getByTestId('time-now')).toHaveText('2045');

  const states = dialog().getByTestId('time-states');
  await expect(dialog().getByRole('heading', { name: 'Everyone in 2045' })).toBeVisible();
  await expect(states.locator('tbody tr')).toHaveCount(13);
  await expect(states.locator('tr[data-person="H3"] [data-testid="year-age"]')).toHaveText('60');
  await expect(states.locator('tr[data-person="H1"] [data-state]')).toHaveText('dead since 2041');
  await expect(states.locator('tr[data-person="Z5"] [data-testid="year-age"]')).toHaveText(
    'born 2058',
  );
  await expect(states.locator('tr[data-person="U1"] [data-testid="year-age"]')).toHaveText(
    'unknown',
  );
  await expect(states.locator('tr[data-person="H5"]')).toContainText('Hale');

  const world = dialog().getByTestId('time-world');
  await expect(world.getByRole('heading', { name: 'The world in 2045' })).toBeVisible();
  // The states come right under the time controls, before the world.
  expect(
    await states.evaluate(
      (a, b) => !!(a.compareDocumentPosition(b!) & Node.DOCUMENT_POSITION_FOLLOWING),
      await world.elementHandle(),
    ),
  ).toBe(true);
  await expect(world.getByTestId('time-era')).toContainText('The forties (2040 to 2049)');
  await expect(world.getByTestId('time-era')).toContainText('Grid batteries everywhere.');
  const stripYears = world.getByTestId('time-events').locator('li.we-col');
  await expect(stripYears).toHaveCount(5);
  expect(
    await stripYears.evaluateAll((els) => els.map((e) => e.getAttribute('data-year'))),
  ).toEqual(['2042', '2043', '2044', '2045', '2046']);
  await expect(world.locator('li.we-col[data-year="2045"]')).toHaveAttribute(
    'aria-current',
    'date',
  );
  await expect(world.locator('li.we-col[data-year="2042"]')).toContainText(
    'Grid batteries replace the last coal plant in Guangdong',
  );
  await expect(world.getByTestId('time-strands')).toContainText('Two Kitchens, present');
  // KB-2: inside the world, the era, then the strip, then the strands.
  expect(
    await world
      .locator(
        '[data-testid="time-era"], [data-testid="time-events"], [data-testid="time-strands"]',
      )
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid'))),
  ).toEqual(['time-era', 'time-events', 'time-strands']);

  // TL-4: in the year of death a character is alive and flagged.
  await dialog().getByRole('button', { name: 'Back 1 year' }).click();
  await dialog().getByRole('button', { name: 'Back 1 year' }).click();
  await dialog().getByRole('button', { name: 'Back 1 year' }).click();
  await dialog().getByRole('button', { name: 'Back 1 year' }).click();
  await expect(dialog().getByTestId('time-now')).toHaveText('2041');
  // EX-11: the age is said once, in its own column.
  await expect(states.locator('tr[data-person="H1"] [data-state]')).toHaveText(
    'alive, dies this year',
  );
  await expect(states.locator('tr[data-person="H1"] [data-testid="year-age"]')).toHaveText('83');
  await dialog().getByTestId('time-year').fill('2045');
  await expect(dialog().getByTestId('time-now')).toHaveText('2045');
});

test('KB-2 an event title in the strip opens its entry and closes the dialog', async () => {
  await expect(dialog()).toBeVisible();
  await dialog()
    .getByTestId('time-events')
    .getByRole('button', { name: 'Grid batteries replace the last coal plant in Guangdong' })
    .click();
  await expect(dialog()).toHaveCount(0);
  await expect(editor()).toBeVisible();
  await expect(editor()).toContainText('Grid batteries replace the last coal plant in Guangdong');
});

test('KB-2 TL-2 TL-5 the dialog lists everyone at 2075 and what a character lived through', async () => {
  await page.keyboard.press('Meta+t');
  await expect(dialog()).toBeVisible();
  await dialog().getByTestId('time-year').fill('2075');
  await expect(dialog().getByTestId('time-now')).toHaveText('2075');
  const table = dialog().getByTestId('time-states');
  await expect(table.locator('tr[data-person="H3"] [data-testid="year-age"]')).toHaveText('90');
  await expect(table.locator('tr[data-person="Z5"] [data-testid="year-age"]')).toHaveText('17');
  await expect(table.locator('tr[data-person="H1"] [data-testid="year-age"]')).toHaveText(
    'died 2041',
  );
  await expect(table.locator('tr[data-person="U1"] [data-testid="year-age"]')).toHaveText(
    'unknown',
  );
  const disclosure = dialog().getByTestId('time-lived');
  await disclosure.getByText('Lived through', { exact: true }).click();
  const lived = disclosure.getByTestId('lived-through');
  await lived.getByLabel('Lived through by').selectOption({ label: 'Iris Hale-Zhou' });
  await expect(lived.locator('tr[data-event="E3"]')).toContainText('2034');
  await expect(lived.locator('tr[data-event="E3"] td').nth(1)).toHaveText('3');
  await expect(lived.locator('tr[data-event="E3"]')).toContainText('formative');
  await expect(lived.locator('tr[data-event="E10"]')).toHaveCount(0);
  await closeDialog();
});

test('KB-2 TL-7 compare is a disclosure in the dialog: two characters side by side, every 5 years or every year', async () => {
  await page.keyboard.press('Meta+t');
  const disclosure = dialog().getByTestId('time-compare');
  await expect(disclosure).not.toHaveAttribute('open', '');
  await disclosure.getByText('Compare two characters', { exact: true }).click();
  const view = disclosure.getByTestId('compare-view');
  await view.getByLabel('First').selectOption({ label: 'Margaret Hale' });
  await view.getByLabel('Second').selectOption({ label: 'Iris Hale-Zhou' });
  await view.getByLabel('From').fill('2030');
  await view.getByLabel('To').fill('2045');
  const rows = view.getByTestId('compare-table').locator('tbody tr');
  await expect(rows).toHaveCount(4);
  await expect(view.locator('tr[data-year="2040"]')).toContainText('82');
  await expect(view.locator('tr[data-year="2040"]')).toContainText('73 years');
  await expect(view.locator('tr[data-year="2045"]')).toContainText('dead (2041)');
  await view.getByLabel('Step', { exact: true }).selectOption({ label: 'Every year' });
  await expect(rows).toHaveCount(16);
  await closeDialog();
});

test('KB-8 NF-2 SM-6 by keyboard: the App menu opens from the rail, the top bar button opens the dialog, and its disclosures and strip answer Enter', async () => {
  await rail(page, 'Characters').click();
  // The App menu: Enter opens it on its first item, the arrows move, Enter picks, focus comes back.
  await fromTop();
  await tabTo(appButton());
  await page.keyboard.press('Enter');
  await expect(appMenu()).toBeVisible();
  await expect(appMenu().getByRole('menuitem', { name: 'Search and filters' })).toBeFocused();
  // IP-13: All sections is the last group, so End reaches its last section.
  await page.keyboard.press('End');
  await expect(appMenu().getByRole('menuitem', { name: 'Continuity findings' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(appMenu().getByRole('menuitem', { name: 'Search and filters' })).toBeFocused();
  // A56: From the notebook sits after Review queue, so Lists is four down.
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
  await expect(appMenu().getByRole('menuitem', { name: 'Lists' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(appMenu()).toBeHidden();
  await expect(rail(page, 'Lists')).toHaveAttribute('aria-current', 'page');
  await expect(appButton()).toBeFocused();
  // ArrowUp on the button opens it on the last item; Tab closes it and moves on.
  await page.keyboard.press('ArrowUp');
  await expect(appMenu().getByRole('menuitem', { name: 'Continuity findings' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(appMenu()).toBeHidden();

  // The top bar's year button, then Escape returns focus to it.
  await invoke('storyTime.set', { time: { year: 2045 } });
  await expect(page.getByTestId('status-time')).toContainText('Story time 2045');
  const open = page.getByTestId('top-open-year');
  await fromTop();
  await tabTo(open);
  await page.keyboard.press('Enter');
  await expect(dialog()).toBeVisible();
  await expect(dialog().getByTestId('time-year')).toBeFocused();
  await closeDialog();
  await expect(open).toBeFocused();

  // Cmd+T, then Tab to the Compare disclosure and open it with Enter.
  await page.keyboard.press('Meta+t');
  await expect(dialog()).toBeVisible();
  const compare = dialog().getByTestId('time-compare');
  await tabTo(compare.locator('summary'));
  await page.keyboard.press('Enter');
  await expect(compare).toHaveAttribute('open', '');
  await tabTo(compare.getByLabel('First'));
  await page.keyboard.type('Ruth');
  await expect(compare.getByTestId('compare-table')).toContainText('Ruth Hale');
  const lived = dialog().getByTestId('time-lived');
  await tabTo(lived.locator('summary'));
  await page.keyboard.press('Enter');
  await expect(lived.getByTestId('lived-table')).toBeVisible();
  // Focus stays in the dialog through the new parts (the trap knows the disclosures).
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press('Tab');
    expect(await dialog().evaluate((d) => d.contains(document.activeElement))).toBe(true);
  }
  // An event title in the strip opens its entry with Enter.
  const event = dialog()
    .getByTestId('time-events')
    .getByRole('button', { name: 'Grid batteries replace the last coal plant in Guangdong' });
  await tabTo(event);
  await page.keyboard.press('Enter');
  await expect(dialog()).toHaveCount(0);
  await expect(editor()).toContainText('Grid batteries replace the last coal plant in Guangdong');
});

// ---------- A47 IP-5: the dialog's rows are links and fields ----------

const person = (id: string) => dialog().locator(`tr[data-person="${id}"]`);
const top = (testid: string) => page.getByTestId(testid);
const character = async (id: string) =>
  (await invoke('entry.get', { collection: 'characters', id })).entry;
const era = async () =>
  (await invoke('entry.get', { collection: 'eraStates', id: 'ERA-2040' })).entry;

async function openAt(year: number) {
  await invoke('storyTime.set', { time: { year } });
  await page.keyboard.press('Meta+t');
  await expect(dialog()).toBeVisible();
  await expect(dialog().getByTestId('time-now')).toHaveText(String(year));
}

test("IP-5 a person's name in the dialog opens their page and closes the dialog", async () => {
  await rail(page, 'Characters').click();
  await openAt(2045);
  await person('H3').getByTestId('year-person').click();
  await expect(dialog()).toHaveCount(0);
  await expect(editor()).toHaveAttribute('data-entry-id', 'H3');
});

test('IP-5 birth and death edit in place in the row, the state and age follow at once, each is one undo step, and opening a field moves no row', async () => {
  await openAt(2045);
  await expect(person('H3').getByTestId('year-age')).toHaveText('60');
  await expect(person('H3').getByTestId('year-birth')).toHaveText('1985');
  const rows = async () =>
    dialog()
      .locator('[data-testid="time-states"] tbody tr')
      .evaluateAll((els) =>
        els.slice(0, 6).map((e) => {
          const r = e.getBoundingClientRect();
          const cells = [...e.children].map((c) => Math.round(c.getBoundingClientRect().width));
          return [Math.round(r.y), Math.round(r.height), ...cells];
        }),
      );
  const before = await rows();
  await person('H3').getByTestId('year-birth').locator('.editable-text').click();
  await expect(person('H3').getByTestId('year-birth').locator('input')).toBeFocused();
  expect(await rows()).toEqual(before);
  await person('H3').getByTestId('year-birth').locator('input').fill('1990');
  await person('H3').getByTestId('year-birth').locator('input').press('Enter');
  await expect.poll(async () => (await character('H3')).birth).toEqual({ year: 1990 });
  await expect(person('H3').getByTestId('year-age')).toHaveText('55');
  // Death: H6 dies in 2044, so in 2045 he is dead.
  await fillEditable(person('H6').getByTestId('year-death'), '2044');
  await expect.poll(async () => (await character('H6')).death).toEqual({ year: 2044 });
  await expect(person('H6').locator('[data-state]')).toHaveText('dead since 2044');
  await closeDialog();
  await top('top-undo').click();
  await expect.poll(async () => (await character('H6')).death).toBeNull();
  await top('top-undo').click();
  await expect.poll(async () => (await character('H3')).birth).toEqual({ year: 1985 });
  await openAt(2045);
  await expect(person('H3').getByTestId('year-age')).toHaveText('60');
  await closeDialog();
});

test('IP-5 the era panel edits its name, start, end and body in place', async () => {
  await openAt(2045);
  const panel = dialog().getByTestId('time-era');
  await fillEditable(panel.getByTestId('era-name'), 'The battery forties');
  await expect.poll(async () => (await era()).name).toBe('The battery forties');
  expect((await era()).title).toBe('The battery forties');
  await fillEditable(panel.getByTestId('era-start'), '2041');
  await expect.poll(async () => (await era()).startYear).toBe(2041);
  await fillEditable(panel.getByTestId('era-end'), '2050');
  await expect.poll(async () => (await era()).endYear).toBe(2050);
  await expect(panel).toContainText('The battery forties (2041 to 2050)');
  await panel.getByTestId('era-body').locator('.editable-text').click();
  await page.keyboard.press('Meta+a');
  await page.keyboard.type('Grid batteries in every house.');
  await page.keyboard.press('Meta+Enter');
  await expect.poll(async () => (await era()).body).toBe('Grid batteries in every house.');
  await expect(panel.getByTestId('era-body')).toContainText('Grid batteries in every house.');
  await closeDialog();
  for (let i = 0; i < 4; i++) await top('top-undo').click();
  await expect
    .poll(async () => {
      const e = await era();
      return [e.name, e.title, e.startYear, e.endYear];
    })
    .toEqual(['The forties', 'The forties', 2040, 2049]);
  expect((await era()).body).toContain('Grid batteries everywhere.');
});

test('IP-5 IP-14 a year no era covers offers a new era named from the template', async () => {
  await invoke('settings.set', { templates: { eraName: 'Unnamed era' } });
  await openAt(2150);
  const panel = dialog().getByTestId('time-era');
  await expect(panel).toContainText('No era covers 2150.');
  await panel.getByTestId('era-add').click();
  await expect(panel.getByTestId('era-name')).toHaveText('Unnamed era');
  await expect(panel).toContainText('Unnamed era (2150 to 2159)');
  await closeDialog();
  await top('top-undo').click();
  await openAt(2150);
  await expect(dialog().getByTestId('time-era')).toContainText('No era covers 2150.');
  await closeDialog();
  await invoke('settings.set', { templates: { eraName: 'New era' } });
});

test("IP-5 a chapter strand in the year opens the chapter's bar on the Outline, scrolled into view and focused, with its popover closed", async () => {
  await rail(page, 'Characters').click();
  await openAt(2085);
  const strand = dialog().locator('[data-testid="year-strand"][data-chapter="CH8"]');
  await expect(strand).toHaveText('Chapter 8: Noor, present (primary)');
  await strand.click();
  await expect(dialog()).toHaveCount(0);
  const outline = page.getByTestId('outline-view');
  await expect(outline).toBeVisible();
  const bar = outline.locator('[data-testid="chapter-bar"][data-chapter="CH8"]');
  await expect(bar).toBeFocused();
  await expect(bar).toBeInViewport();
  await expect(outline.getByTestId('strand-popover')).toHaveCount(0);
  // From the Outline itself it works the same.
  await openAt(2045);
  await dialog().locator('[data-testid="year-strand"][data-chapter="CH2"]').click();
  await expect(dialog()).toHaveCount(0);
  await expect(outline.locator('[data-testid="chapter-bar"][data-chapter="CH2"]')).toBeFocused();
  await expect(outline.locator('[data-testid="chapter-bar"][data-chapter="CH2"]')).toBeInViewport();
});

test('IP-5 Lived through and Compare link the name to the person', async () => {
  await openAt(2075);
  const lived = dialog().getByTestId('time-lived');
  await lived.getByText('Lived through', { exact: true }).click();
  await lived.getByLabel('Lived through by').selectOption({ label: 'Iris Hale-Zhou' });
  await lived.getByTestId('lived-person').click();
  await expect(dialog()).toHaveCount(0);
  await expect(editor()).toHaveAttribute('data-entry-id', 'H5');
  await openAt(2075);
  const compare = dialog().getByTestId('time-compare');
  await compare.getByText('Compare two characters', { exact: true }).click();
  await compare.getByLabel('Second').selectOption({ label: 'Zhou Lan' });
  await compare.getByTestId('compare-second').click();
  await expect(dialog()).toHaveCount(0);
  await expect(editor()).toHaveAttribute('data-entry-id', 'Z3');
});

test('IP-5 NF-2 by keyboard in both themes: a name link and a birth field are reached with Tab and show a focus ring, Enter opens the field and Escape closes only the field; headings and fields use the primary text colour', async () => {
  const theme0 = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    await openAt(2045);
    const link = person('H3').getByTestId('year-person');
    await tabTo(link);
    await expect(link).toHaveCSS('outline-style', 'solid');
    const birth = person('H3').getByTestId('year-birth').locator('.editable-text');
    await tabTo(birth);
    await expect(birth).toHaveCSS('outline-style', 'solid');
    await page.keyboard.press('Enter');
    await expect(person('H3').getByTestId('year-birth').locator('input')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(person('H3').getByTestId('year-birth').locator('input')).toHaveCount(0);
    await expect(dialog()).toBeVisible();
    await expect(birth).toBeFocused();
    const read = await dialog().evaluate((d) => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--ink)';
      document.body.append(probe);
      const fg = getComputedStyle(probe).color;
      probe.remove();
      const els = [
        ...d.querySelectorAll(
          '[data-testid="time-states"] th, [data-testid="time-states"] .editable-text, [data-testid="time-era"] .editable-text',
        ),
      ];
      return { fg, colors: els.map((e) => getComputedStyle(e).color) };
    });
    expect(read.colors.length).toBeGreaterThan(10);
    for (const c of read.colors) expect(c, theme).toBe(read.fg);
    // Enter on a name opens the page.
    await link.focus();
    await page.keyboard.press('Enter');
    await expect(dialog()).toHaveCount(0);
    await expect(editor()).toHaveAttribute('data-entry-id', 'H3');
  }
  await page.evaluate(
    (t) =>
      t === null
        ? document.documentElement.removeAttribute('data-theme')
        : document.documentElement.setAttribute('data-theme', t),
    theme0,
  );
});

test('A57 the dialog carries no instructions; month and day appear after "+ month", and Year only puts them away', async () => {
  await invoke('storyTime.set', { time: { year: 2040 } });
  await page.keyboard.press('Meta+t');
  await expect(dialog()).toBeVisible();
  for (const gone of [
    'Leave month and day blank',
    'None set',
    'Setting the time never changes an entry',
    'Enter an age',
    'no start year yet',
  ]) {
    await expect(dialog()).not.toContainText(gone);
  }
  await expect(dialog().getByTestId('time-chapter')).toContainText('None');
  await expect(dialog().getByLabel('Month', { exact: true })).toHaveCount(0);
  await dialog().getByRole('button', { name: '+ month' }).click();
  const month = dialog().getByLabel('Month', { exact: true });
  await expect(month).toBeFocused();
  await month.fill('3');
  await expect(dialog().getByTestId('time-now')).toHaveText('2040-03');
  await dialog().getByLabel('Day', { exact: true }).fill('14');
  await expect(dialog().getByTestId('time-now')).toHaveText('2040-03-14');
  await closeDialog();
  // A time with a month opens with the boxes showing.
  await page.keyboard.press('Meta+t');
  await expect(dialog().getByLabel('Month', { exact: true })).toHaveValue('3');
  await dialog().getByRole('button', { name: 'Year only' }).click();
  await expect(dialog().getByTestId('time-now')).toHaveText('2040');
  await expect(dialog().getByLabel('Month', { exact: true })).toHaveCount(0);
  await expect(dialog().getByRole('button', { name: '+ month' })).toBeVisible();
  await expect.poll(async () => (await invoke('storyTime.get', {})).time).toEqual({ year: 2040 });
  await closeDialog();
});

test('A57 the age box takes digits only and the year moves as it is typed; a strand moves it as it is picked', async () => {
  await page.keyboard.press('Meta+t');
  await expect(dialog()).toBeVisible();
  await dialog().getByLabel('Character').selectOption({ label: 'Iris Hale-Zhou' });
  const age = dialog().getByLabel('Age', { exact: true });
  await age.pressSequentially('1x9.');
  await expect(age).toHaveValue('19');
  await expect(dialog().getByTestId('time-now')).toHaveText('2050');
  await expect(dialog().getByTestId('time-note')).toContainText('Iris Hale-Zhou is 19 in 2050');
  await age.fill('');
  await expect(dialog().getByTestId('time-now')).toHaveText('2050');
  await dialog()
    .getByLabel('Strand')
    .selectOption({ label: 'Chapter 2: Two Kitchens, backstory (2032)' });
  await expect(dialog().getByTestId('time-now')).toHaveText('2032');
  // The strand and the year agree, so there is nothing to move; one year on, there is.
  await expect(dialog().getByRole('button', { name: /^Also move that strand/ })).toHaveCount(0);
  await dialog().getByRole('button', { name: 'Forward 1 year' }).click();
  await expect(
    dialog().getByRole('button', { name: 'Also move that strand to 2033' }),
  ).toBeVisible();
  await dialog().getByRole('button', { name: 'Clear the chapter' }).click();
  await closeDialog();
  await invoke('storyTime.set', { time: { year: 2040 } });
});

// ---------- A59 DS-6, DS-8: the year dial and the ribbon in the top bar ----------

const statusTime = () => page.getByTestId('status-time');
const timeColour = () =>
  page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--time)';
    document.body.append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  });

test('DS-6 the dial drags, wheels, steps and types the year, and the era button opens the year', async () => {
  await rail(page, 'Characters').click();
  await invoke('storyTime.set', { time: { year: 2045 } });
  const bar = page.getByTestId('top-bar');
  const year = bar.getByTestId('top-year');
  await expect(year).toHaveValue('2045');
  await expect(statusTime()).toContainText('Story time 2045');
  // The slider and the separate year box are gone; the year is one spinbutton.
  await expect(bar.getByTestId('top-year-slider')).toHaveCount(0);
  await expect(bar.getByRole('slider')).toHaveCount(0);
  await expect(bar.getByRole('spinbutton', { name: 'Story year' })).toHaveCount(1);
  await expect(year).toHaveAttribute('aria-valuenow', '2045');
  const min = Number(await year.getAttribute('aria-valuemin'));
  const max = Number(await year.getAttribute('aria-valuemax'));
  expect(min).toBeLessThan(2045);
  expect(max).toBeGreaterThan(2045);
  await expect(bar).toContainText('Story time');
  // The year is display-xl in the time colour, at a fixed width.
  await expect(year).toHaveCSS('font-size', '56px');
  await expect(year).toHaveCSS('color', await timeColour());
  await expect(year).toHaveCSS('font-variant-numeric', 'lining-nums tabular-nums');
  await expect(year).not.toBeEditable();
  const width = (await year.boundingBox())!.width;

  // A drag sideways: six pixels a year, right later and left earlier. A drag never opens the year.
  const at = async () => {
    const b = (await year.boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  let p = await at();
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 31, p.y, { steps: 6 });
  await expect(year).toHaveValue('2050');
  await expect(statusTime()).toContainText('Story time 2050');
  await expect(year).toHaveAttribute('data-dragging', 'true');
  await page.mouse.move(p.x - 30, p.y, { steps: 6 });
  await page.mouse.up();
  await expect(year).toHaveValue('2040');
  await expect(statusTime()).toContainText('Story time 2040');
  await expect(year).not.toBeEditable();
  await expect(year).not.toHaveAttribute('data-dragging');
  expect((await year.boundingBox())!.width).toBe(width);

  // The wheel: one a notch, up later and down earlier.
  p = await at();
  await page.mouse.move(p.x, p.y);
  await page.mouse.wheel(0, -100);
  await expect(year).toHaveValue('2041');
  await expect(statusTime()).toContainText('Story time 2041');
  await page.mouse.wheel(0, 100);
  await page.mouse.wheel(0, 100);
  await expect(year).toHaveValue('2039');
  await expect(statusTime()).toContainText('Story time 2039');

  // Left and Right by one, Shift by ten. Each committed change settles the year.
  await year.focus();
  const settled = await year.getAttribute('data-settle');
  await page.keyboard.press('ArrowRight');
  await expect(year).toHaveValue('2040');
  await expect(year).toHaveAttribute('aria-valuenow', '2040');
  await expect(year).not.toHaveAttribute('data-settle', settled ?? '');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(statusTime()).toContainText('Story time 2050');
  await page.keyboard.press('ArrowLeft');
  await expect(statusTime()).toContainText('Story time 2049');
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(statusTime()).toContainText('Story time 2039');

  // Enter opens the typed year in place: digits only, committed on Enter, never per keystroke.
  await page.keyboard.press('Enter');
  await expect(year).toBeEditable();
  await expect(year).toBeFocused();
  await page.keyboard.type('2x04a5');
  await expect(year).toHaveValue('2045');
  await expect(statusTime()).toContainText('Story time 2039');
  await page.keyboard.press('Enter');
  await expect(statusTime()).toContainText('Story time 2045');
  await expect(year).not.toBeEditable();
  // Escape puts the year back.
  await page.keyboard.press('Enter');
  await page.keyboard.type('1999');
  await page.keyboard.press('Escape');
  await expect(year).toHaveValue('2045');
  await expect(year).not.toBeEditable();
  await expect(statusTime()).toContainText('Story time 2045');

  // Digits typed on the dial open it with what is typed.
  await page.keyboard.type('2047');
  await expect(year).toBeEditable();
  await expect(year).toHaveValue('2047');
  await expect(statusTime()).toContainText('Story time 2045');
  await page.keyboard.press('Enter');
  await expect(statusTime()).toContainText('Story time 2047');
  await expect(year).not.toBeEditable();

  // A click without a drag opens it too, and leaving the box commits.
  await year.click();
  await expect(year).toBeEditable();
  await year.fill('2032');
  await expect(statusTime()).toContainText('Story time 2047');
  await bar.getByTestId('top-writing').focus();
  await expect(statusTime()).toContainText('Story time 2032');
  await expect(year).toHaveValue('2032');
  await expect.poll(async () => (await invoke('storyTime.get', {})).time).toEqual({ year: 2032 });

  // The era beside the year is the button that opens the year (KB-2).
  await invoke('storyTime.set', { time: { year: 2045 } });
  const era = bar.getByTestId('top-open-year');
  await expect(era).toHaveText('The forties');
  await expect(era).toHaveAccessibleName('Open the year, The forties');
  await expect(era).toHaveAttribute('aria-keyshortcuts', 'Meta+T');
  await expect(era).toHaveCSS('font-weight', '600');
  await era.click();
  await expect(dialog()).toBeVisible();
  await expect(dialog().getByTestId('time-now')).toHaveText('2045');
  await closeDialog();

  // The settle eases per imprint (saga out, fantasy overshoot, poetry linear) over 320ms.
  const ease = () =>
    page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--settle').trim(),
    );
  expect(await ease()).toBe('cubic-bezier(0.2, 0.7, 0.2, 1)');
  await page.evaluate(() => document.documentElement.setAttribute('data-imprint', 'fantasy'));
  expect(await ease()).toBe('cubic-bezier(0.3, 1.4, 0.5, 1)');
  await page.evaluate(() => document.documentElement.setAttribute('data-imprint', 'poetry'));
  expect(await ease()).toBe('linear');
  await page.evaluate(() => document.documentElement.setAttribute('data-imprint', 'saga'));
  await year.focus();
  await page.keyboard.press('ArrowRight');
  await expect(year).toHaveCSS('animation-duration', '0.32s');
  // Under reduced motion the year switches.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.keyboard.press('ArrowLeft');
  await expect(year).toHaveCSS('animation-name', 'none');
  await page.emulateMedia({ reducedMotion: null });
  await expect(statusTime()).toContainText('Story time 2045');

  // The top bar holds the dial, Writing, the Desk and Music (A61, MU-4) only.
  await expect(bar.getByTestId('top-undo')).toHaveCount(0);
  await expect(bar.getByTestId('top-redo')).toHaveCount(0);
  await expect(bar.getByTestId('top-changes')).toHaveCount(0);
  await expect(bar.getByRole('button')).toHaveText(['The forties', 'Desk', 'Music']);
  await expect(bar.getByTestId('top-relevant')).toHaveText('Desk');
});

test('DS-8 picking a chapter in Writing hangs the ribbon with its number, and clearing it takes the ribbon down', async () => {
  await invoke('storyTime.set', { time: { year: 2045 } });
  const bar = page.getByTestId('top-bar');
  const writing = bar.getByTestId('top-writing');
  const ribbon = page.getByTestId('ribbon');
  await expect(writing).toHaveValue('');
  await expect(ribbon).toHaveCount(0);

  await writing.selectOption({ label: 'Chapter 2: Two Kitchens, backstory (2032)' });
  await expect(ribbon).toBeVisible();
  await expect(ribbon).toHaveAttribute('aria-label', 'Writing chapter 2');
  await expect(ribbon).toHaveText('2');
  await expect(statusTime()).toContainText('Story time 2032');
  await expect(bar.getByTestId('top-year')).toHaveValue('2032');
  // A 14 by 52 strip of the time colour hanging from the bar's lower edge at its right.
  await expect(ribbon).toHaveCSS('width', '14px');
  await expect(ribbon).toHaveCSS('height', '52px');
  await expect(ribbon).toHaveCSS('background-color', await timeColour());
  await expect(ribbon).toHaveCSS('clip-path', /polygon/);
  const b = (await bar.boundingBox())!;
  const r = (await ribbon.boundingBox())!;
  expect(Math.abs(r.y - (b.y + b.height))).toBeLessThanOrEqual(1);
  expect(r.x).toBeGreaterThan(b.x + b.width / 2);
  expect(r.x + r.width).toBeLessThanOrEqual(b.x + b.width);
  // It drops in over 200ms.
  await expect(ribbon).toHaveCSS('animation-duration', '0.2s');
  await expect(ribbon).toHaveCSS('animation-name', 'ribbon-drop');

  await writing.selectOption({ label: 'Chapter 6: The Letter, present (2045)' });
  await expect(ribbon).toHaveAttribute('aria-label', 'Writing chapter 6');
  await expect(ribbon).toHaveText('6');
  await expect(statusTime()).toContainText('Story time 2045');

  await writing.selectOption('');
  await expect(ribbon).toHaveCount(0);
  await expect(statusTime()).toContainText('Story time 2045');
  await expect.poll(async () => (await invoke('storyTime.get', {})).time).toEqual({ year: 2045 });

  // Under reduced motion it simply appears.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await writing.selectOption({ label: 'Chapter 2: Two Kitchens, present (2045)' });
  await expect(ribbon).toHaveCSS('animation-name', 'none');
  await expect(ribbon).toHaveCSS('height', '52px');
  await writing.selectOption('');
  await expect(ribbon).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: null });
});
