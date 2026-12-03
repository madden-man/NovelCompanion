import { expect, test } from '@playwright/test';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { MongoClient } from 'mongodb';
import type { Invoke } from '../helpers/t5';
import { readFixture } from '../helpers/loadFixture';
import {
  changes,
  field,
  fileDb,
  fillEditable,
  invokeVia,
  launch,
  rail,
  sectionList,
  seedFixture,
} from './helpers';
import type { TestDb } from './helpers';

let db: TestDb;
let app: ElectronApplication;
let page: Page;
let invoke: Invoke;

const SLUG = 'plot-fixture';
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
  await invoke('bible.create', { slug: SLUG, name: 'Plot fixture' });
  await invoke('bible.open', { slug: SLUG });
  await expect(page.getByTestId('workspace')).toBeVisible();
  const seeded = await invoke('entry.list', { collection: 'eraStates', trash: 'exclude' });
  for (const e of seeded.entries) {
    await invoke('entry.delete', { collection: 'eraStates', id: e.entry._id });
  }
  for (const label of ['Portland', 'Guangzhou']) {
    await invoke('lists.addItem', { listId: 'communities', label, parentId: null });
  }
  const order = ['customSections', ...Object.keys(fixture).filter((c) => c !== 'customSections')];
  for (const c of order) {
    if (c === 'lists' || !fixture[c]?.length) continue;
    await seedFixture(
      invoke,
      fixture[c]!.map((d) => ({ collection: c as never, data: strip(d) })),
    );
  }
  // An outline over the fixture's eight chapters: two scenes in chapter 1, two (and a note) in 2, one each after.
  await invoke('sceneOutline.set', { text: OUTLINE.join('\n'), breaks: BREAKS });
});

test.afterAll(async () => {
  await app?.close();
});

/** The fixture outline, one line per entry; chapter 2 holds lines 2 to 4. */
const OUTLINE = [
  '- Mara reads the archive door',
  '- She finds the key',
  '- Two kitchens at dawn',
  '  - the smell of rice',
  '- The kettle',
  '- Wedding in the rain',
  '- The funeral',
  '- Candles lit',
  '- The letter arrives',
  '- Rain in Guangzhou',
  '- Noor',
];
const BREAKS = { CH1: 0, CH2: 2, CH3: 5, CH4: 6, CH5: 7, CH6: 8, CH7: 9, CH8: 10 };

const view = () => page.getByTestId('outline-view');
const section = (id: string) => view().locator(`[data-testid="scene-text"][data-section="${id}"]`);
const bar = (id: string) => view().locator(`[data-testid="chapter-bar"][data-chapter="${id}"]`);
const yearOf = (scene: number) =>
  view().locator(`.sl[data-scene="${scene}"]`).getByTestId('scene-year');
const stored = () => invoke('sceneOutline.get', {});
// A43: Undo and Redo are in the top bar on every screen.
const undo = () => page.getByTestId('top-undo').click();
const redo = () => page.getByTestId('top-redo').click();
const readingOrder = async (id: string) =>
  (await invoke('entry.get', { collection: 'chapters', id })).entry.readingOrder;
const chapterIds = () =>
  view()
    .getByTestId('chapter-bar')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-chapter')));
async function box(l: Locator) {
  const b = await l.boundingBox();
  if (!b) throw new Error('Not on screen.');
  return b;
}
/** The row of a chapter: its text cell, which its bar sits beside. */
const row = (id: string) => view().locator(`[data-row="${id}"] .scene-edit`);
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(6);
const boundary = (upper: string, lower: string) =>
  view().locator(`[data-testid="boundary"][data-upper="${upper}"][data-lower="${lower}"]`);
const lineOf = (key: string, line: number) =>
  view().locator(`[data-row="${key}"] .sl[data-line="${line}"]`);

test('SM-7 A46 the Outline opens on two panels: one bar per chapter in reading order beside its own scenes, a divider between sections, no trash until a drag, no Actions menus, no headings in the text or year grid', async () => {
  await rail(page, 'Outline').click();
  await expect(view().getByTestId('chapter-bar')).toHaveCount(fixture.chapters!.length);
  expect(await chapterIds()).toEqual(['CH1', 'CH2', 'CH3', 'CH4', 'CH5', 'CH6', 'CH7', 'CH8']);
  await expect(bar('CH2').getByTestId('chapter-title')).toHaveText('Two Kitchens');
  await expect(bar('CH2')).toContainText('Ch 2');
  // A46: one flat list; the only sign of the parts is a divider where the second one starts.
  await expect(view().getByTestId('chapter-part')).toHaveCount(0);
  await expect(view().getByTestId('divider')).toHaveCount(1);
  await expect(boundary('CH4', 'CH5').getByTestId('divider')).toContainText('Part Two: The Letter');
  await expect(view().getByTestId('boundary')).toHaveCount(7);
  await expect(view().getByText('Actions', { exact: true })).toHaveCount(0);
  await expect(view().getByTestId('scene-trash')).toHaveCount(0);
  await expect(bar('CH2').getByTestId('chapter-scenes')).toHaveText('2 scenes');
  await expect(bar('CH4').getByTestId('chapter-scenes')).toHaveText('1 scene');
  // Each section holds only its own scene lines; the chapter names are on the bars.
  await expect(section('CH2')).toHaveValue(
    '- Two kitchens at dawn\n  - the smell of rice\n- The kettle',
  );
  await expect(view().getByTestId('scene-count')).toHaveText('10 scenes');
  // The scene numbers run on across the chapters in the gutter.
  await expect(view().locator('.sl[data-scene="3"] .sl-no')).toHaveText('3');
  // Every bar spans exactly the lines of its section, side by side with them.
  for (const id of ['CH1', 'CH2', 'CH8']) {
    const b = await box(bar(id));
    const r = await box(row(id));
    near(b.y, r.y + 3);
    near(b.y + b.height, r.y + r.height - 3);
    expect(b.x).toBeGreaterThan(r.x + r.width - 2);
  }
  // SM-12: the year grid and its toggle are gone.
  await expect(page.getByRole('button', { name: 'Year grid', exact: true })).toHaveCount(0);
  await expect(page.getByTestId('outline-grid')).toHaveCount(0);
});

test('PL-5 the scene text keeps its rules: Enter continues a bullet, Cmd+] and Cmd+[ indent, autosave to Saved, Up carries on into the section above, and the text survives leaving the screen', async () => {
  const eight = section('CH8');
  await eight.click();
  await eight.press('Meta+ArrowDown');
  await eight.press('Enter');
  await eight.pressSequentially('Noor at the window');
  await eight.press('Meta+]');
  await expect(eight).toHaveValue('- Noor\n  - Noor at the window');
  // An indented bullet belongs to the scene above it.
  await expect(view().getByTestId('scene-count')).toHaveText('10 scenes');
  await eight.press('Meta+[');
  await expect(view().getByTestId('scene-count')).toHaveText('11 scenes');
  await expect(bar('CH8').getByTestId('chapter-scenes')).toHaveText('2 scenes');
  await expect(view().getByTestId('scene-autosave')).toHaveText('Saved');
  await expect
    .poll(async () => (await stored()).text)
    .toBe([...OUTLINE, '- Noor at the window'].join('\n'));
  expect((await stored()).breaks).toEqual(BREAKS);
  expect(await stored()).not.toHaveProperty('ranges');
  // Up on the first line carries on into the section above.
  await eight.press('Meta+ArrowUp');
  await eight.press('ArrowUp');
  await expect(section('CH7')).toBeFocused();
  // The text is still there after leaving and coming back.
  await rail(page, 'Characters').click();
  await rail(page, 'Outline').click();
  await expect(section('CH8')).toHaveValue('- Noor\n- Noor at the window');
});

test('SM-5 a year typed in the gutter is stored in years and shown beside the scene; the scene below inherits it faded until it has its own; the first scene shows the chapter year', async () => {
  // Chapter 2 (2045) holds scenes 3 and 4; both show 2045 faded, from the chapter.
  for (const n of [3, 4]) {
    await expect(yearOf(n)).toHaveValue('');
    await expect(yearOf(n)).toHaveAttribute('placeholder', '2045');
    await expect(yearOf(n)).toHaveAttribute('data-own', 'false');
    await expect(yearOf(n)).toHaveClass(/inherited/);
  }
  // A46: focused, an inherited year fills in so it can be edited; left as it was it stays inherited.
  await yearOf(3).click();
  await expect(yearOf(3)).toHaveValue('2045');
  await yearOf(4).click();
  await expect(yearOf(3)).toHaveValue('');
  await expect(yearOf(3)).toHaveAttribute('data-own', 'false');
  await expect(yearOf(4)).toHaveValue('2045');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('6');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await stored()).years).toEqual({ '4': 2046 });
  await expect(yearOf(4)).toHaveValue('2046');
  await expect(yearOf(4)).toHaveAttribute('data-own', 'true');
  await expect(yearOf(4)).not.toHaveClass(/inherited/);
  // A committed year is one undo step.
  await undo();
  await expect.poll(async () => (await stored()).years).toEqual({});
  await expect(yearOf(4)).toHaveValue('');
  await expect(yearOf(4)).toHaveAttribute('placeholder', '2045');
  await redo();
  await expect.poll(async () => (await stored()).years).toEqual({ '4': 2046 });
  await expect(yearOf(4)).toHaveValue('2046');
  // A new scene below inherits 2046, faded.
  const two = section('CH2');
  await two.click();
  await two.press('Meta+ArrowDown');
  await two.press('Enter');
  await two.pressSequentially('The kettle sings');
  await expect(yearOf(5)).toHaveAttribute('placeholder', '2046');
  await expect(yearOf(5)).toHaveAttribute('data-own', 'false');
  // Given its own year it stops inheriting; cleared, it inherits again.
  await yearOf(5).fill('2050');
  await yearOf(5).press('Enter');
  await expect.poll(async () => (await stored()).years).toEqual({ '4': 2046, '5': 2050 });
  await expect(yearOf(5)).toHaveAttribute('data-own', 'true');
  await yearOf(5).fill('');
  await yearOf(5).press('Enter');
  await expect.poll(async () => (await stored()).years).toEqual({ '4': 2046 });
  await expect(yearOf(5)).toHaveAttribute('placeholder', '2046');
  // Inheritance stops at the next chapter: chapter 3's first scene shows 2029, its own chapter's year.
  await expect(yearOf(6)).toHaveAttribute('placeholder', '2029');
  // The first scene follows its chapter's year at once.
  await bar('CH2').getByTestId('chapter-year').fill('2044');
  await bar('CH2').getByTestId('chapter-year').press('Enter');
  await expect(yearOf(3)).toHaveAttribute('placeholder', '2044');
  await undo();
  await expect(yearOf(3)).toHaveAttribute('placeholder', '2045');
});

/** Drag the line between two chapters to just below `line` of section `key`. */
async function dragLine(upper: string, lower: string, key: string, line: number) {
  const grip = boundary(upper, lower).getByTestId('boundary-grip');
  await grip.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const g = await box(grip);
  const l = await box(lineOf(key, line));
  await page.mouse.move(g.x + g.width / 3, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(g.x + g.width / 3, l.y + l.height * 0.85, { steps: 6 });
  await page.mouse.up();
}

/** Drag a bar by its grip to a point on the screen. */
async function dragBar(id: string, to: { x?: number; y: number }) {
  const grip = await box(bar(id).getByTestId('chapter-grip'));
  await page.mouse.move(grip.x + 4, grip.y + 4);
  await page.mouse.down();
  await page.mouse.move(to.x ?? grip.x + 4, to.y, { steps: 8 });
  await page.mouse.up();
}

test('A46 dragging the line between two chapters moves lines either way, an indented line too; each drag is one Undo step', async () => {
  // Chapter 1 holds lines 0 and 1; chapter 2 starts at "Two kitchens at dawn".
  await expect(bar('CH2').getByTestId('chapter-scenes')).toHaveText('3 scenes');
  await dragLine('CH1', 'CH2', 'CH2', 0);
  await expect.poll(async () => (await stored()).breaks.CH2).toBe(3);
  await expect(bar('CH1').getByTestId('chapter-scenes')).toHaveText('3 scenes');
  await expect(section('CH1')).toHaveValue(
    '- Mara reads the archive door\n- She finds the key\n- Two kitchens at dawn',
  );
  // The chapter below can start on an indented line; it keeps it, with no scene of its own above.
  await expect(section('CH2')).toHaveValue(
    '  - the smell of rice\n- The kettle\n- The kettle sings',
  );
  await expect(bar('CH2').getByTestId('chapter-scenes')).toHaveText('2 scenes');
  // The years stay on their lines; scene 3 now shows chapter 1's year.
  expect((await stored()).years).toEqual({ '4': 2046 });
  await expect(yearOf(3)).toHaveAttribute('placeholder', '2075');
  near((await box(bar('CH2'))).y, (await box(row('CH2'))).y + 3);
  // A second drag takes the indented line too.
  await dragLine('CH1', 'CH2', 'CH2', 0);
  await expect.poll(async () => (await stored()).breaks.CH2).toBe(4);
  await undo();
  await expect.poll(async () => (await stored()).breaks.CH2).toBe(3);
  await undo();
  await expect.poll(async () => (await stored()).breaks.CH2).toBe(2);
  await expect(bar('CH2').getByTestId('chapter-scenes')).toHaveText('3 scenes');
  await redo();
  await expect.poll(async () => (await stored()).breaks.CH2).toBe(3);
  await undo();
  await expect.poll(async () => (await stored()).breaks.CH2).toBe(2);
  // Upward: chapter 3 takes the last line of chapter 2.
  await dragLine('CH2', 'CH3', 'CH2', 2);
  await expect.poll(async () => (await stored()).breaks.CH3).toBe(5);
  await expect(section('CH3')).toHaveValue('- The kettle sings\n- Wedding in the rain');
  await undo();
  await expect.poll(async () => (await stored()).breaks.CH3).toBe(6);
  // From the keyboard: the line is focusable, and Down and Up move it a line.
  const grip = boundary('CH1', 'CH2').getByTestId('boundary-grip');
  await grip.focus();
  await page.keyboard.press('ArrowDown');
  await expect.poll(async () => (await stored()).breaks.CH2).toBe(3);
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => (await stored()).breaks.CH2).toBe(2);
});

test('SM-7 dragging a bar below the next bar moves the chapter: its scenes and years move with it and the reading numbers change; one Undo restores both', async () => {
  const before = await stored();
  await bar('CH1').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const target = await box(bar('CH2'));
  await dragBar('CH1', { y: target.y + target.height * 0.75 });
  await expect.poll(() => readingOrder('CH1')).toBe(2);
  expect(await readingOrder('CH2')).toBe(1);
  await expect.poll(chapterIds).toEqual(['CH2', 'CH1', 'CH3', 'CH4', 'CH5', 'CH6', 'CH7', 'CH8']);
  await expect(bar('CH1')).toContainText('Ch 2');
  await expect
    .poll(async () => (await stored()).text)
    .toBe(
      [
        '- Two kitchens at dawn',
        '  - the smell of rice',
        '- The kettle',
        '- The kettle sings',
        '- Mara reads the archive door',
        '- She finds the key',
        ...OUTLINE.slice(5),
        '- Noor at the window',
      ].join('\n'),
    );
  expect((await stored()).years).toEqual({ '2': 2046 });
  expect((await stored()).breaks).toMatchObject({ CH2: 0, CH1: 4, CH3: 6 });
  await undo();
  await expect.poll(() => readingOrder('CH1')).toBe(1);
  expect(await readingOrder('CH2')).toBe(2);
  await expect.poll(async () => (await stored()).text).toBe(before.text);
  expect((await stored()).years).toEqual(before.years);
  await expect.poll(chapterIds).toEqual(['CH1', 'CH2', 'CH3', 'CH4', 'CH5', 'CH6', 'CH7', 'CH8']);
});

test('SM-7 NF-2 from a focused bar: Up and Down move it past its neighbour, each one Undo step', async () => {
  // Escape then Tab goes from a chapter's text to its bar.
  await section('CH3').focus();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect(bar('CH3')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => readingOrder('CH3')).toBe(2);
  await expect.poll(chapterIds).toEqual(['CH1', 'CH3', 'CH2', 'CH4', 'CH5', 'CH6', 'CH7', 'CH8']);
  await expect(bar('CH3')).toBeFocused();
  await expect(section('CH3')).toHaveValue('- Wedding in the rain');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => readingOrder('CH3')).toBe(3);
  await expect(bar('CH3')).toBeFocused();
  await undo();
  await expect.poll(() => readingOrder('CH3')).toBe(2);
  await undo();
  await expect.poll(() => readingOrder('CH3')).toBe(3);
});

test('SM-7 the two panels scroll as one: a bar stays beside its first scene as the outline scrolls', async () => {
  const many = Array.from({ length: 40 }, (_, i) => `- Noor, day ${i + 1}`).join('\n');
  await section('CH8').fill(many);
  await expect(view().getByTestId('scene-autosave')).toHaveText('Saved');
  const scroller = page.getByTestId('outline-scroll');
  await scroller.evaluate((el) => el.scrollTo(0, 0));
  const first = view().locator('[data-row="CH7"] .sl[data-scene]').first();
  const before = { bar: (await box(bar('CH7'))).y, scene: (await box(first)).y };
  near(before.bar, before.scene - 6 + 3);
  await scroller.evaluate((el) => el.scrollTo(0, 400));
  await expect.poll(async () => (await box(first)).y).toBeLessThan(before.scene - 300);
  const after = { bar: (await box(bar('CH7'))).y, scene: (await box(first)).y };
  near(after.bar - after.scene, before.bar - before.scene);
  await scroller.evaluate((el) => el.scrollTo(0, 0));
  await section('CH8').fill('- Noor\n- Noor at the window');
  await expect(view().getByTestId('scene-autosave')).toHaveText('Saved');
});

test('SM-5 PL-5 versions keep the years: restoring an older version brings its years back', async () => {
  // The edits so far share one version; age it by 8 days (past the default 7) so the next edit opens a new one.
  const aged = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
  const raw = await new MongoClient(db.uri).connect();
  try {
    await raw
      .db(db.name)
      .collection(`${SLUG}.sceneOutlineVersions`)
      .updateMany({}, { $set: { at: aged, until: aged } });
  } finally {
    await raw.close();
  }
  expect((await stored()).years).toEqual({ '4': 2046 });
  await yearOf(4).fill('2047');
  await yearOf(4).press('Enter');
  await expect.poll(async () => (await stored()).years).toEqual({ '4': 2047 });
  const versions = view().getByTestId('scene-versions');
  await versions.locator('summary').click();
  await expect(versions.getByTestId('scene-version')).toHaveCount(2);
  const old = versions.getByTestId('scene-version').nth(1);
  await old.getByRole('button').first().click();
  await expect(versions.locator('textarea')).toHaveValue(/Two kitchens at dawn/);
  await old.getByRole('button', { name: 'Restore this version' }).click();
  await expect(yearOf(4)).toHaveValue('2046');
  expect((await stored()).years).toEqual({ '4': 2046 });
  await expect(versions.getByTestId('scene-version')).toHaveCount(3);
  await versions.locator('summary').click();
});

test('KB-3 A46 New chapter at the foot is one undo step', async () => {
  const foot = view().getByTestId('track-foot');
  const ids = await chapterIds();
  await foot.getByRole('button', { name: 'New chapter', exact: true }).click();
  await expect(view().getByTestId('chapter-bar')).toHaveCount(ids.length + 1);
  const made = view().getByTestId('chapter-bar').last();
  const id = (await made.getAttribute('data-chapter'))!;
  await expect(made.getByTestId('chapter-title')).toHaveText('New chapter');
  expect((await invoke('entry.get', { collection: 'chapters', id })).entry).toMatchObject({
    partId: 'PT2',
    readingOrder: ids.length + 1,
  });
  // Its text takes the focus with one empty scene line, and its break is stored at the end.
  await expect(section(id)).toBeFocused();
  await expect(section(id)).toHaveValue('- ');
  const lines = (await stored()).text.split('\n').length;
  await expect.poll(async () => (await stored()).breaks[id]).toBe(lines);
  await undo();
  await expect(view().getByTestId('chapter-bar')).toHaveCount(ids.length);
  expect((await invoke('entry.get', { collection: 'chapters', id })).entry.deletedAt).toBeTruthy();
  expect(await chapterIds()).toEqual(ids);
});

const chapterOf = async (id: string) =>
  (await invoke('entry.get', { collection: 'chapters', id })).entry;
const partNumber = async (id: string) =>
  (await invoke('entry.get', { collection: 'parts', id })).entry.number;

test('A46 A57 a chapter dragged onto the trash, which shows only during the drag, goes, its lines join the chapter above, and Undo brings both back; Delete on a focused bar does the same', async () => {
  // The chapter made and undone above has left the stored outline.
  await expect.poll(async () => Object.keys((await stored()).breaks)).toHaveLength(8);
  const before = await stored();
  const trash = view().getByTestId('scene-trash');
  await expect(trash).toHaveCount(0);
  await bar('CH4').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  // The trash appears once the grip is pulled, and goes when the drag ends.
  const grip = await box(bar('CH4').getByTestId('chapter-grip'));
  await page.mouse.move(grip.x + 4, grip.y + 4);
  await page.mouse.down();
  await page.mouse.move(grip.x + 4, grip.y + 30, { steps: 3 });
  await expect(trash).toBeVisible();
  const t = await box(trash);
  await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(trash).toHaveCount(0);
  await expect(bar('CH4')).toHaveCount(0);
  await expect(view().getByTestId('scene-done')).toContainText('After the Funeral is in the trash');
  await expect(section('CH3')).toHaveValue('- Wedding in the rain\n- The funeral');
  await expect.poll(async () => Object.keys((await stored()).breaks)).not.toContain('CH4');
  expect((await stored()).text).toBe(before.text);
  expect((await chapterOf('CH4')).deletedAt).toBeTruthy();
  await undo();
  await expect(bar('CH4')).toHaveCount(1);
  await expect(section('CH4')).toHaveValue('- The funeral');
  await expect(section('CH3')).toHaveValue('- Wedding in the rain');
  await expect.poll(async () => (await stored()).breaks).toEqual(before.breaks);
  expect((await stored()).years).toEqual(before.years);
  // Redo trashes it again with its lines handed up, and Undo brings both back once more.
  await redo();
  await expect(bar('CH4')).toHaveCount(0);
  await expect(section('CH3')).toHaveValue('- Wedding in the rain\n- The funeral');
  await undo();
  await expect(bar('CH4')).toHaveCount(1);
  await expect.poll(async () => (await stored()).breaks).toEqual(before.breaks);
  // Delete on a focused bar.
  await bar('CH4').focus();
  await page.keyboard.press('Delete');
  await expect(bar('CH4')).toHaveCount(0);
  await undo();
  await expect(bar('CH4')).toHaveCount(1);
  await expect.poll(async () => (await stored()).breaks).toEqual(before.breaks);
});

test('PL-3 KB-3 A54 chapter numbers count the live chapters from 1: trashing the second chapter makes the next one 2, and Undo brings 3 back', async () => {
  const no = (id: string) => bar(id).locator('.cbar-no');
  await expect(no('CH2')).toHaveText('Ch 2');
  await expect(no('CH3')).toHaveText('Ch 3');
  await expect(no('CH4')).toHaveText('Ch 4');
  await bar('CH2').focus();
  await page.keyboard.press('Delete');
  await expect(bar('CH2')).toHaveCount(0);
  // The stored reading order keeps its gap; the shown numbers do not.
  expect(await readingOrder('CH3')).toBe(3);
  await expect(no('CH3')).toHaveText('Ch 2');
  await expect(no('CH4')).toHaveText('Ch 3');
  await expect(bar('CH3')).toHaveAttribute('aria-label', /^Chapter 2, /);
  await undo();
  await expect(bar('CH2')).toHaveCount(1);
  await expect(no('CH2')).toHaveText('Ch 2');
  await expect(no('CH3')).toHaveText('Ch 3');
  await expect(no('CH4')).toHaveText('Ch 4');
});

test('A46 a bar dragged across a divider joins the section on the other side; Undo puts it back', async () => {
  const lowerOf = () =>
    view()
      .getByTestId('divider')
      .evaluateAll((els) =>
        els.map((e) => e.closest('[data-testid="boundary"]')?.getAttribute('data-lower')),
      );
  expect(await lowerOf()).toEqual(['CH5']);
  // Chapter 4 dropped just under the divider: first in the section below.
  await bar('CH5').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await dragBar('CH4', { y: (await box(bar('CH5'))).y + 4 });
  await expect.poll(async () => (await chapterOf('CH4')).partId).toBe('PT2');
  await expect.poll(lowerOf).toEqual(['CH4']);
  expect(await chapterIds()).toEqual(['CH1', 'CH2', 'CH3', 'CH4', 'CH5', 'CH6', 'CH7', 'CH8']);
  await expect(section('CH4')).toHaveValue('- The funeral');
  await undo();
  await expect.poll(async () => (await chapterOf('CH4')).partId).toBe('PT1');
  await expect.poll(lowerOf).toEqual(['CH5']);
  // Chapter 5 dropped just over the divider: last in the section above.
  const four = await box(bar('CH4'));
  await dragBar('CH5', { y: four.y + four.height + 2 });
  await expect.poll(async () => (await chapterOf('CH5')).partId).toBe('PT1');
  await expect.poll(lowerOf).toEqual(['CH6']);
  await undo();
  await expect.poll(async () => (await chapterOf('CH5')).partId).toBe('PT2');
  await expect.poll(lowerOf).toEqual(['CH5']);
});

test('A46 a divider is added between two chapters, named in place, and removed; each is one undo step', async () => {
  // + Section before chapter 3: chapters 3 and 4 start a new section, numbered after part one.
  const line = boundary('CH2', 'CH3');
  await line.hover();
  await expect(line.getByTestId('add-divider')).toHaveText('+ Section');
  await line.getByTestId('add-divider').click();
  await expect(view().getByTestId('divider')).toHaveCount(2);
  await expect.poll(async () => (await chapterOf('CH3')).partId).not.toBe('PT1');
  const made = String((await chapterOf('CH3')).partId);
  // The chapters move one write at a time, chapter 3 first.
  await expect.poll(async () => (await chapterOf('CH4')).partId).toBe(made);
  expect(await partNumber(made)).toBe(2);
  expect(await partNumber('PT2')).toBe(3);
  await expect(line.getByTestId('divider-name')).toHaveText('New section');
  // Renamed in place.
  await line.getByTestId('divider-name').click();
  await line.getByLabel('Divider name').fill('Slack Water');
  await line.getByLabel('Divider name').press('Enter');
  await expect
    .poll(async () => (await invoke('entry.get', { collection: 'parts', id: made })).entry.title)
    .toBe('Slack Water');
  await undo();
  await expect(line.getByTestId('divider-name')).toHaveText('New section');
  await undo();
  await expect(view().getByTestId('divider')).toHaveCount(1);
  await expect.poll(async () => (await chapterOf('CH3')).partId).toBe('PT1');
  await expect.poll(() => partNumber('PT2')).toBe(2);
  expect(
    (await invoke('entry.get', { collection: 'parts', id: made })).entry.deletedAt,
  ).toBeTruthy();
  // × on a divider: the chapters below it join the section above, and its part goes to the trash.
  await boundary('CH4', 'CH5').getByTestId('remove-divider').click();
  await expect(view().getByTestId('divider')).toHaveCount(0);
  await expect.poll(async () => (await chapterOf('CH8')).partId).toBe('PT1');
  // The part goes to the trash after its last chapter has moved.
  await expect
    .poll(
      async () => (await invoke('entry.get', { collection: 'parts', id: 'PT2' })).entry.deletedAt,
    )
    .toBeTruthy();
  expect(await chapterIds()).toEqual(['CH1', 'CH2', 'CH3', 'CH4', 'CH5', 'CH6', 'CH7', 'CH8']);
  await undo();
  await expect(view().getByTestId('divider')).toHaveCount(1);
  await expect.poll(async () => (await chapterOf('CH5')).partId).toBe('PT2');
  expect((await chapterOf('CH8')).partId).toBe('PT2');
  expect(
    (await invoke('entry.get', { collection: 'parts', id: 'PT2' })).entry.deletedAt,
  ).toBeFalsy();
});

test('KB-3 A40 A43 each chapter bar shows its title, story year and scene count (the bullets of its section), edits the title and the year as one undo step each, and opens the chapter page', async () => {
  // There is no side panel: everything the panel held is on the bar.
  await expect(page.getByTestId('outline-inspector')).toHaveCount(0);
  // The count is the top-level bullets of the chapter's section.
  const bullets = async (id: string) =>
    (await section(id).inputValue()).split('\n').filter((l) => /^[-*•]\s?.*\S/.test(l)).length;
  for (const id of ['CH2', 'CH6']) {
    const n = await bullets(id);
    await expect(bar(id).getByTestId('chapter-scenes')).toHaveText(
      `${n} ${n === 1 ? 'scene' : 'scenes'}`,
    );
  }
  await expect(bar('CH6').getByTestId('chapter-title')).toHaveText('The Letter');
  await expect(bar('CH6').getByTestId('chapter-year')).toHaveValue('2045');
  // The title is renamed in place on the bar and writes on Enter.
  await bar('CH6').getByTestId('chapter-title').click();
  await page.keyboard.press('Meta+a');
  await page.keyboard.type('The Letter, Again');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await chapterOf('CH6')).title).toBe('The Letter, Again');
  await expect(bar('CH6').getByTestId('chapter-title')).toHaveText('The Letter, Again');
  // The year moves the primary strand.
  await bar('CH6').getByTestId('chapter-year').fill('2047');
  await bar('CH6').getByTestId('chapter-year').press('Enter');
  await expect
    .poll(async () => ((await chapterOf('CH6')).strands as { startYear: number }[])[0]!.startYear)
    .toBe(2047);
  // One undo step each (ED-3), from the top bar.
  await undo();
  await expect(bar('CH6').getByTestId('chapter-year')).toHaveValue('2045');
  await undo();
  await expect(bar('CH6').getByTestId('chapter-title')).toHaveText('The Letter');
  // Open on the bar opens the chapter's own page.
  await bar('CH6').getByTestId('chapter-open').click();
  await expect(page.getByTestId('editor')).toHaveAttribute('data-entry-id', 'CH6');
  await expect(page.getByTestId('editor').getByTestId('chapter-strand').first()).toBeVisible();
  await rail(page, 'Outline').click();
  await expect(view()).toBeVisible();
});

/** The chapter's own page, opened from the Chapters list under More (A40). */
async function openChapterPage(id: string) {
  await sectionList(page, 'Chapters');
  const title = String((await chapterOf(id)).title);
  await page
    .getByRole('button', { name: new RegExp(title) })
    .first()
    .click();
  const editor = page.getByTestId('editor');
  await expect(editor).toHaveAttribute('data-entry-id', id);
  return editor;
}
const pageSaved = () =>
  expect(page.getByTestId('editor').getByTestId('autosave')).toHaveText('Saved');

test('KB-3 A40 the chapter page under More edits strand label, end year, places, a new strand and the primary choice', async () => {
  const editor = await openChapterPage('CH6');
  type S = {
    id: string;
    label: string;
    startYear: number;
    endYear: number | null;
    primary: boolean;
    placeIds: string[];
  };
  const strands = async () => (await chapterOf('CH6')).strands as S[];

  await field(editor, 'strands.0.label').locator('input').fill('now');
  await field(editor, 'strands.0.endYear').locator('input').fill('2047');
  await pageSaved();
  await expect
    .poll(async () => (await strands())[0])
    .toMatchObject({ label: 'now', startYear: 2045, endYear: 2047 });

  // Places: add one, see it on the page, remove it.
  const first = editor.locator('[data-strand="CH6-present"]');
  await first.getByLabel('Add a place to now').selectOption({ label: 'Portland > The Hale house' });
  await pageSaved();
  await expect.poll(async () => (await strands())[0]!.placeIds).toEqual(['PLC2']);
  await expect(first.getByTestId('chapter-places')).toHaveText('Places: Portland > The Hale house');
  await first.getByRole('button', { name: 'Remove Portland > The Hale house from now' }).click();
  await pageSaved();
  await expect.poll(async () => (await strands())[0]!.placeIds).toEqual([]);
  await expect(first.getByTestId('chapter-places')).toHaveCount(0);

  // A new strand, made primary: the chapter's story year follows it.
  await editor.getByRole('button', { name: 'Add a strand' }).click();
  await field(editor, 'strands.1.startYear').locator('input').fill('2030');
  await editor.getByTestId('chapter-strand').nth(1).getByLabel('Primary strand').check();
  await pageSaved();
  await expect
    .poll(async () => (await strands()).map((s) => [s.label, s.startYear, s.primary]))
    .toEqual([
      ['now', 2045, false],
      ['backstory', 2030, true],
    ]);
  await rail(page, 'Outline').click();
  await expect(bar('CH6').getByTestId('chapter-year')).toHaveValue('2030');
  // Removing it hands the primary choice back to the strand that is left.
  const again = await openChapterPage('CH6');
  await again.getByRole('button', { name: 'Remove the strand backstory' }).click();
  await pageSaved();
  await expect
    .poll(async () => (await strands()).map((s) => [s.id, s.primary]))
    .toEqual([['CH6-present', true]]);
  await rail(page, 'Outline').click();
  await expect(bar('CH6').getByTestId('chapter-year')).toHaveValue('2045');
});

test('KB-3 A40 the chapter page under More edits a strand point of view and characters present', async () => {
  const editor = await openChapterPage('CH4');
  const strand = editor.locator('[data-strand="CH4-present"]');
  await strand.getByLabel('Point of view').selectOption({ label: 'Iris Hale-Zhou' });
  await strand.getByLabel('Add a character to present').selectOption({ label: 'Iris Hale-Zhou' });
  await pageSaved();
  await strand.getByRole('button', { name: 'Move Iris Hale-Zhou up in present' }).click();
  await pageSaved();
  await expect
    .poll(async () => {
      const ch = await chapterOf('CH4');
      const s = (ch.strands as { povCharacterId: string; characterIds: string[] }[])[0]!;
      return [s.povCharacterId, s.characterIds];
    })
    .toEqual(['H5', ['H1', 'H2', 'H3', 'H5', 'H4']]);
  // The chapter page shows her age in that strand year.
  await expect(strand.locator('[data-character="H5"]')).toContainText('alive, age 1');
  await rail(page, 'Outline').click();
  await expect(view()).toBeVisible();
});

test('SM-7 A46 NF-2 the Outline by keyboard: a scene year, the chapter name on its bar, its story year, Open and the line between chapters', async () => {
  // Escape then Shift+Tab from a chapter's text reaches the year field of its last scene, filled in from above.
  await section('CH1').focus();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+Tab');
  await expect(yearOf(2)).toBeFocused();
  await expect(yearOf(2)).toHaveValue('2075');
  await page.keyboard.type('2076');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await stored()).years).toEqual({ '1': 2076, '4': 2046 });
  // Tab: the text, then (after Escape) the bar, then the chapter name, renamed in place with Enter (IP-1).
  await page.keyboard.press('Tab');
  await expect(section('CH1')).toBeFocused();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect(bar('CH1')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(bar('CH1').getByTestId('chapter-title-text')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Meta+a');
  await page.keyboard.type('The Archive Door');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await chapterOf('CH1')).title).toBe('The Archive Door');
  await expect(bar('CH1').getByTestId('chapter-title-text')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(bar('CH1').getByTestId('chapter-more')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(bar('CH1').getByTestId('chapter-year')).toBeFocused();
  await undo();
  await expect(bar('CH1').getByTestId('chapter-title')).toHaveText("The Archivist's Door");
  // Then Open, the strand chip and Written (IP-3), then the line under the chapter, which Down moves a line.
  await bar('CH1').getByTestId('chapter-year').focus();
  await page.keyboard.press('Tab');
  await expect(bar('CH1').getByTestId('chapter-open')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(bar('CH1').getByTestId('strand-chip')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(bar('CH1').getByTestId('chapter-written')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(boundary('CH1', 'CH2').getByTestId('boundary-grip')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect.poll(async () => (await stored()).breaks.CH2).toBe(3);
  await undo();
  await expect.poll(async () => (await stored()).breaks.CH2).toBe(2);
});

// ---------- A57: no instructions; handles, a menu and keys on the controls instead ----------

test('A57 the Outline carries no instruction text: no hint paragraph, no gesture tooltips, no sentences in Parts or Versions', async () => {
  await rail(page, 'Outline').click();
  await expect(view().getByTestId('chapter-bar')).toHaveCount(8);
  for (const gone of [
    'Drag the line between two chapters',
    'Cmd+Enter starts a new chapter',
    'A part is a section of chapters',
    'Every change is kept',
    'Undo brings it back',
    'The first change makes one',
  ]) {
    await expect(view().getByText(gone)).toHaveCount(0);
  }
  await view().getByTestId('outline-parts').locator('summary').click();
  await view().getByTestId('scene-versions').locator('summary').click();
  await expect(view().getByText('A part is a section of chapters')).toHaveCount(0);
  await expect(view().getByText('Every change is kept')).toHaveCount(0);
  // No tooltip on the bar, the line between chapters, + Section or a divider's remove button.
  const titled = await view().evaluate(
    (el) =>
      [
        ...el.querySelectorAll(
          '[data-testid="chapter-bar"][title], [data-testid="boundary-grip"][title], [data-testid="add-divider"][title], [data-testid="remove-divider"][title], .ol-name[title]',
        ),
      ].length,
  );
  expect(titled).toBe(0);
  // An empty scene list names its content, not a gesture.
  await expect(section('CH1')).toHaveAttribute('placeholder', 'First scene');
  await view().getByTestId('outline-parts').locator('summary').click();
  await view().getByTestId('scene-versions').locator('summary').click();
});

test('DS-11 the chapter being written wears the time band on the track', async () => {
  await rail(page, 'Outline').click();
  await expect(bar('CH2')).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const colour = (token: string) =>
    page.evaluate((t) => {
      const p = document.createElement('span');
      p.style.color = `var(--${t})`;
      document.body.append(p);
      const out = getComputedStyle(p).color;
      p.remove();
      return out;
    }, token);
  const look = (id: string) =>
    bar(id).evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        bg: s.backgroundColor,
        outline: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`,
        offset: s.outlineOffset,
      };
    });
  const before = await look('CH3');
  await invoke('storyTime.set', {
    time: { year: 2045, chapterId: 'CH2', strandId: 'CH2-present' },
  });
  await expect(bar('CH2')).toHaveAttribute('data-writing', 'true');
  await expect(view().locator('[data-testid="chapter-bar"][data-writing]')).toHaveCount(1);
  // The writing band's fill and a 2px time outline inside the bar's edge.
  expect(await look('CH2')).toEqual({
    bg: await colour('time-soft'),
    outline: `solid 2px ${await colour('time')}`,
    offset: '-2px',
  });
  // The other chapters keep their family tints and wear no outline.
  const other = await look('CH3');
  expect(other).toEqual(before);
  expect(other.bg).not.toBe(await colour('time-soft'));
  // The part divider is an eyebrow.
  expect(
    await view()
      .getByTestId('divider')
      .first()
      .evaluate((el) => {
        const s = getComputedStyle(el);
        return [s.fontSize, s.textTransform, s.letterSpacing];
      }),
  ).toEqual(['12px', 'uppercase', '0.96px']);
  // The band follows the Writing pick, and with no chapter no bar wears it.
  await invoke('storyTime.set', {
    time: { year: 2045, chapterId: 'CH3', strandId: 'CH3-present' },
  });
  await expect(bar('CH3')).toHaveAttribute('data-writing', 'true');
  await expect(bar('CH2')).not.toHaveAttribute('data-writing');
  await invoke('storyTime.set', { time: { year: 2045 } });
  await expect(view().locator('[data-testid="chapter-bar"][data-writing]')).toHaveCount(0);
  expect((await look('CH2')).bg).not.toBe(await colour('time-soft'));
});

test('A57 each bar has a grip, each line between chapters a pill handle, and + Section sits in the gap, faint until hovered', async () => {
  const grip = bar('CH2').getByTestId('chapter-grip');
  await expect(grip).toBeVisible();
  expect(await grip.evaluate((el) => getComputedStyle(el).cursor)).toBe('grab');
  const seam = boundary('CH2', 'CH3');
  expect(await seam.evaluate((el) => getComputedStyle(el).cursor)).toBe('row-resize');
  // The pill shows at rest.
  expect(
    await seam
      .getByTestId('boundary-grip')
      .evaluate((el) => getComputedStyle(el, '::after').opacity),
  ).toBe('1');
  const add = seam.getByTestId('add-divider');
  await view().getByRole('heading', { name: 'Outline', level: 2 }).hover();
  const rest = Number(await add.evaluate((el) => getComputedStyle(el).opacity));
  expect(rest).toBeGreaterThan(0);
  expect(rest).toBeLessThan(1);
  await seam.hover();
  await expect.poll(async () => add.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
  await expect(add).toHaveText('+ Section');
});

test('A57 the chapter menu lists Move up, Move down, New chapter at this line and Delete chapter with their keys, and each works', async () => {
  const more = bar('CH3').getByTestId('chapter-more');
  const menu = bar('CH3').getByTestId('chapter-menu');
  await bar('CH3').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await expect(menu).toBeHidden();
  await more.click();
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem')).toHaveText([
    'Move up↑',
    'Move down↓',
    'New chapter at this line⌘⏎',
    'Delete chapter⌫',
  ]);
  await expect(menu.locator('kbd')).toHaveCount(4);
  await expect(menu.getByRole('menuitem', { name: /Move up/ })).toBeFocused();
  // Move down from a click.
  await menu.getByTestId('chapter-move-down').click();
  await expect.poll(chapterIds).toEqual(['CH1', 'CH2', 'CH4', 'CH3', 'CH5', 'CH6', 'CH7', 'CH8']);
  await expect(bar('CH3')).toBeFocused();
  // Move up from the keyboard: Enter opens the menu on its first item.
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(menu.getByTestId('chapter-move-up')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(chapterIds).toEqual(['CH1', 'CH2', 'CH3', 'CH4', 'CH5', 'CH6', 'CH7', 'CH8']);
  await undo();
  await undo();
  await expect.poll(() => readingOrder('CH3')).toBe(3);
  // The first chapter cannot move up; Escape closes the menu with the focus on its button.
  await bar('CH1').getByTestId('chapter-more').click();
  await expect(bar('CH1').getByTestId('chapter-move-up')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(bar('CH1').getByTestId('chapter-menu')).toBeHidden();
  await expect(bar('CH1').getByTestId('chapter-more')).toBeFocused();

  // New chapter at this line: the caret's line in chapter 2 starts a new chapter after it.
  const ids = await chapterIds();
  const two = await section('CH2').inputValue();
  await section('CH2').click();
  await section('CH2').press('Meta+ArrowDown');
  await bar('CH2').getByTestId('chapter-more').click();
  await bar('CH2').getByTestId('chapter-new-here').click();
  await expect(view().getByTestId('chapter-bar')).toHaveCount(ids.length + 1);
  const made = (await chapterIds())[2]!;
  expect(ids).not.toContain(made);
  await expect(section(made)).toHaveValue(two.split('\n').at(-1)!);
  await expect(section('CH2')).toHaveValue(two.split('\n').slice(0, -1).join('\n'));
  await undo();
  await expect(view().getByTestId('chapter-bar')).toHaveCount(ids.length);
  await expect(section('CH2')).toHaveValue(two);

  // Delete chapter: the toast says it went and carries Undo, which brings it back.
  await bar('CH4').getByTestId('chapter-more').click();
  await bar('CH4').getByTestId('chapter-delete').click();
  await expect(bar('CH4')).toHaveCount(0);
  const done = view().getByTestId('scene-done');
  await expect(done).toContainText('After the Funeral is in the trash.');
  await expect(done.getByTestId('scene-done-undo')).toBeFocused();
  await done.getByTestId('scene-done-undo').click();
  await expect(bar('CH4')).toHaveCount(1);
  await expect(done).toHaveCount(0);
  await expect.poll(chapterIds).toEqual(ids);
});

test('A57 PL-5 while editing, Tab and Shift+Tab indent and outdent a scene line beside Cmd+] and Cmd+[, and after Escape Tab leaves the text', async () => {
  const eight = section('CH8');
  const was = await eight.inputValue();
  // The pointer puts the caret in, so the writer is editing.
  await eight.click();
  await eight.press('Meta+ArrowDown');
  await eight.press('Enter');
  await eight.pressSequentially('Noor on the stairs');
  await page.keyboard.press('Tab');
  await expect(eight).toBeFocused();
  await expect(eight).toHaveValue(`${was}\n  - Noor on the stairs`);
  await page.keyboard.press('Shift+Tab');
  await expect(eight).toHaveValue(`${was}\n- Noor on the stairs`);
  await page.keyboard.press('Meta+]');
  await expect(eight).toHaveValue(`${was}\n  - Noor on the stairs`);
  await page.keyboard.press('Meta+[');
  await expect(eight).toHaveValue(`${was}\n- Noor on the stairs`);
  // Escape ends editing: Cmd+] and Cmd+[ still work, and Tab moves on to the bar beside it.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Meta+]');
  await expect(eight).toHaveValue(`${was}\n  - Noor on the stairs`);
  await page.keyboard.press('Meta+[');
  await expect(eight).toHaveValue(`${was}\n- Noor on the stairs`);
  await page.keyboard.press('Tab');
  await expect(bar('CH8')).toBeFocused();
  await expect(eight).toHaveValue(`${was}\n- Noor on the stairs`);
  await expect.poll(async () => (await stored()).text).toContain('- Noor on the stairs');
  // Put the text back.
  await eight.fill(was);
  await bar('CH8').focus();
  await expect.poll(async () => (await stored()).text).not.toContain('Noor on the stairs');
});

/** The last scene year field in a chapter's row, just before its text in the Tab order. */
const lastYearIn = (id: string) =>
  view().locator(`[data-row="${id}"] [data-testid="scene-year"]`).last();

test('A57 PL-5 focus that arrives by Tab in a scene field with words leaves on the next Tab and changes nothing', async () => {
  const three = section('CH3');
  const was = await three.inputValue();
  expect(was).toMatch(/\w/);
  const before = (await stored()).text;
  await lastYearIn('CH3').focus();
  await page.keyboard.press('Tab');
  await expect(three).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(bar('CH3')).toBeFocused();
  await expect(three).toHaveValue(was);
  // Shift+Tab back into the text, and Shift+Tab again leaves it the other way, still unchanged.
  await page.keyboard.press('Shift+Tab');
  await expect(three).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(lastYearIn('CH3')).toBeFocused();
  await expect(three).toHaveValue(was);
  expect((await stored()).text).toBe(before);
});

test('A57 PL-5 a fresh bullet made with Enter indents on Tab', async () => {
  const three = section('CH3');
  const was = await three.inputValue();
  // Focus arrives by Tab; Enter makes a fresh, empty bullet and starts editing.
  await lastYearIn('CH3').focus();
  await page.keyboard.press('Tab');
  await expect(three).toBeFocused();
  await page.keyboard.press('Meta+ArrowDown');
  await page.keyboard.press('Enter');
  await expect(three).toHaveValue(`${was}\n- `);
  await page.keyboard.press('Tab');
  await expect(three).toBeFocused();
  await expect(three).toHaveValue(`${was}\n  - `);
  await page.keyboard.press('Shift+Tab');
  await expect(three).toHaveValue(`${was}\n- `);
  await expect(bar('CH3')).toHaveCount(1);
  // Put the text back.
  await three.fill(was);
  await bar('CH3').focus();
  await expect.poll(async () => (await stored()).text).not.toMatch(/Wedding in the rain\n\s*- \n/);
});

test('A57 PL-5 Tab cannot indent a line past the cap', async () => {
  const eight = section('CH8');
  const was = await eight.inputValue();
  await eight.click();
  await eight.press('Meta+ArrowDown');
  await eight.press('Enter');
  await eight.pressSequentially('Noor on the stairs');
  // One level under the scene above, and no deeper however often Tab is pressed.
  for (let i = 0; i < 4; i++) await page.keyboard.press('Tab');
  await expect(eight).toBeFocused();
  await expect(eight).toHaveValue(`${was}\n  - Noor on the stairs`);
  await page.keyboard.press('Meta+]');
  await expect(eight).toHaveValue(`${was}\n  - Noor on the stairs`);
  // Under that line, the next one goes one level deeper still, and stops there.
  await eight.press('Enter');
  await eight.pressSequentially('the banister');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Tab');
  await expect(eight).toHaveValue(`${was}\n  - Noor on the stairs\n    - the banister`);
  // Put the text back.
  await eight.fill(was);
  await bar('CH8').focus();
  await expect.poll(async () => (await stored()).text).not.toContain('Noor on the stairs');
});

// ---------- A47: strands on the bars, the first part, scene typing, Parts ----------

type StrandDoc = {
  id: string;
  label: string;
  startYear: number;
  endYear: number | null;
  primary: boolean;
  povCharacterId: string | null;
  characterIds: string[];
  placeIds: string[];
};
const strandsOf = async (id: string) => (await chapterOf(id)).strands as StrandDoc[];
const pop = () => view().getByTestId('strand-popover');
const notice = () => page.getByTestId('undo-notice');
async function openPop(id: string) {
  await bar(id).getByTestId('strand-chip').click();
  await expect(pop()).toBeVisible();
  await expect(pop()).toHaveAttribute('data-chapter', id);
}

test('IP-3 the strand chip opens a popover beside the bar that moves nothing; it closes on Escape with the focus back on the chip, on a click outside, and when Tab leaves it', async () => {
  await rail(page, 'Outline').click();
  const chip = bar('CH2').getByTestId('strand-chip');
  await expect(chip).toHaveText('present, 2045');
  await bar('CH2').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const scroll = view().getByTestId('outline-scroll');
  const at = () => scroll.evaluate((el) => el.scrollTop);
  const boxes = async () => ({
    bar2: await box(bar('CH2')),
    row2: await box(row('CH2')),
    bar3: await box(bar('CH3')),
    row3: await box(row('CH3')),
    top: await at(),
  });
  const before = await boxes();
  await chip.click();
  await expect(pop()).toBeVisible();
  await expect(chip).toHaveAttribute('aria-expanded', 'true');
  await expect(pop()).toContainText('Strands of chapter 2');
  // Nothing in the outline moved or scrolled, and the outline behind it is still readable.
  const after = await boxes();
  for (const k of ['bar2', 'row2', 'bar3', 'row3'] as const) {
    near(after[k].x, before[k].x);
    near(after[k].y, before[k].y);
    near(after[k].height, before[k].height);
  }
  expect(after.top).toBe(before.top);
  await expect(section('CH2')).toBeVisible();
  // It sits beside the bar, not over it.
  expect((await box(pop())).x + (await box(pop())).width).toBeLessThanOrEqual(after.bar2.x + 8);
  // Escape closes it and the focus goes back to the chip.
  await page.keyboard.press('Escape');
  await expect(pop()).toHaveCount(0);
  await expect(chip).toBeFocused();
  // Enter on the chip opens it; a click outside closes it.
  await page.keyboard.press('Enter');
  await expect(pop()).toBeVisible();
  await view().getByRole('heading', { name: 'Outline', level: 2 }).click();
  await expect(pop()).toHaveCount(0);
  // Tab through its fields and out of it closes it.
  await chip.click();
  await expect(pop()).toBeVisible();
  for (let i = 0; i < 20 && (await pop().count()) > 0; i++) await page.keyboard.press('Tab');
  await expect(pop()).toHaveCount(0);
  await expect(boundary('CH2', 'CH3').getByTestId('boundary-grip')).toBeFocused();
});

test('IP-3 each field in the popover writes the writing strand as one undo step: label, point of view, characters present (with Add new), places, and the backstory year', async () => {
  const start = await strandsOf('CH2');
  // The label.
  await openPop('CH2');
  await fillEditable(pop().getByTestId('strand-label'), 'now');
  await expect.poll(async () => (await strandsOf('CH2'))[0]!.label).toBe('now');
  await expect(bar('CH2').getByTestId('strand-chip')).toHaveText('now, 2045');
  await undo();
  await expect.poll(async () => await strandsOf('CH2')).toEqual(start);
  await expect(notice()).toHaveText('Undid: Changed Writing strand label on Two Kitchens');
  // Point of view: a select over the characters present.
  await openPop('CH2');
  await pop().getByTestId('strand-pov').locator('.editable-text').click();
  const pov = pop().getByTestId('strand-pov').locator('select');
  await expect(pov.locator('option')).toHaveText([
    'No point of view',
    'Daniel Hale',
    'Iris Hale-Zhou',
    'Zhou Lan',
  ]);
  await pov.selectOption({ label: 'Zhou Lan' });
  await expect.poll(async () => (await strandsOf('CH2'))[0]!.povCharacterId).toBe('Z3');
  await undo();
  await expect.poll(async () => (await strandsOf('CH2'))[0]!.povCharacterId).toBe('H3');
  // Characters present: remove one, then Add new makes a character and adds her, one step.
  await openPop('CH2');
  const chars = pop().getByTestId('strand-characters');
  await chars
    .getByRole('button', { name: 'Remove Iris Hale-Zhou from Characters present' })
    .click();
  await expect.poll(async () => (await strandsOf('CH2'))[0]!.characterIds).toEqual(['H3', 'Z3']);
  await chars.getByRole('button', { name: 'Add a character' }).click();
  await page.keyboard.type('Add new');
  await chars.getByRole('option', { name: 'Add new...' }).click();
  await chars.getByLabel('Name of the new item for Characters present').fill('Wen Li');
  await chars.getByLabel('Name of the new item for Characters present').press('Enter');
  await expect.poll(async () => (await strandsOf('CH2'))[0]!.characterIds).toHaveLength(3);
  const wen = (await strandsOf('CH2'))[0]!.characterIds[2]!;
  expect((await invoke('entry.get', { collection: 'characters', id: wen })).entry.title).toBe(
    'Wen Li',
  );
  await undo();
  await expect.poll(async () => (await strandsOf('CH2'))[0]!.characterIds).toEqual(['H3', 'Z3']);
  // The undo puts the strand back first, then sends the new character to the trash.
  await expect
    .poll(
      async () =>
        (await invoke('entry.get', { collection: 'characters', id: wen })).entry.deletedAt,
    )
    .toBeTruthy();
  await undo();
  await expect
    .poll(async () => (await strandsOf('CH2'))[0]!.characterIds)
    .toEqual(['H3', 'Z3', 'H5']);
  // Places: the picker lists places by their path.
  await openPop('CH2');
  const where = pop().getByTestId('strand-places');
  await where.getByRole('button', { name: 'Add a place' }).click();
  await page.keyboard.type('Archive');
  await where.getByRole('option', { name: 'Portland > The Archive' }).click();
  await expect.poll(async () => (await strandsOf('CH2'))[0]!.placeIds).toEqual(['PLC2', 'PLC4']);
  await undo();
  await expect.poll(async () => (await strandsOf('CH2'))[0]!.placeIds).toEqual(['PLC2']);
  // The backstory strand's year moves only that strand.
  await openPop('CH2');
  await fillEditable(pop().getByTestId('strand-backstory-year'), '2033');
  await expect.poll(async () => (await strandsOf('CH2'))[1]!.startYear).toBe(2033);
  expect((await strandsOf('CH2'))[0]!.startYear).toBe(2045);
  await undo();
  await expect.poll(async () => await strandsOf('CH2')).toEqual(start);
});

test('IP-3 IP-14 Add one adds a backstory strand labelled from the template, as one undo step', async () => {
  await invoke('settings.set', { templates: { strandBackstory: 'memory' } });
  await openPop('CH6');
  await expect(pop().getByTestId('strand-no-backstory')).toContainText('No backstory strand.');
  await pop().getByTestId('strand-add-backstory').click();
  await expect.poll(async () => (await strandsOf('CH6')).length).toBe(2);
  expect((await strandsOf('CH6'))[1]).toMatchObject({
    label: 'memory',
    startYear: 2045,
    endYear: null,
    primary: false,
  });
  await expect(pop().getByTestId('strand-backstory-year')).toHaveText('2045');
  await undo();
  await expect.poll(async () => (await strandsOf('CH6')).length).toBe(1);
  await invoke('settings.set', { templates: { strandBackstory: 'backstory' } });
});

test('IP-3 the Written toggle on a bar writes the flag as one undo step, by pointer and by keyboard', async () => {
  const toggle = bar('CH6').getByTestId('chapter-written');
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await expect.poll(async () => (await chapterOf('CH6')).written).toBe(true);
  await expect(bar('CH6')).toHaveAttribute('data-written', 'true');
  await undo();
  await expect.poll(async () => (await chapterOf('CH6')).written).toBe(false);
  await expect(toggle).not.toBeChecked();
  await toggle.focus();
  await page.keyboard.press('Space');
  await expect.poll(async () => (await chapterOf('CH6')).written).toBe(true);
  await undo();
  await expect.poll(async () => (await chapterOf('CH6')).written).toBe(false);
});

test("IP-3 the first part's title is a divider above the first chapter that renames in place; its removal joins its chapters to the next section and is not offered when it is the only one", async () => {
  const first = view().getByTestId('first-divider');
  await expect(first).toHaveCount(1);
  await expect(first.getByTestId('divider-name')).toHaveText('Part One: High Water');
  expect((await box(first)).y).toBeLessThan((await box(bar('CH1'))).y);
  await fillEditable(first.getByTestId('divider-name'), 'High Water');
  await expect
    .poll(async () => (await invoke('entry.get', { collection: 'parts', id: 'PT1' })).entry.title)
    .toBe('High Water');
  // Parts reads the same part.
  await expect(
    view().locator('[data-testid="bp-part"][data-part="PT1"] [data-testid="bp-part-title"]'),
  ).toHaveText('High Water');
  await undo();
  await expect(first.getByTestId('divider-name')).toHaveText('Part One: High Water');
  // Removed: chapters 1 to 4 join Part Two, which is now the first and only section.
  await first.getByTestId('remove-divider').click();
  await expect.poll(async () => (await chapterOf('CH1')).partId).toBe('PT2');
  await expect.poll(async () => (await chapterOf('CH4')).partId).toBe('PT2');
  await expect(first.getByTestId('divider-name')).toHaveText('Part Two: The Letter');
  await expect(first.getByTestId('remove-divider')).toHaveCount(0);
  await expect(view().getByTestId('divider')).toHaveCount(0);
  expect(await chapterIds()).toEqual(['CH1', 'CH2', 'CH3', 'CH4', 'CH5', 'CH6', 'CH7', 'CH8']);
  await undo();
  await expect.poll(async () => (await chapterOf('CH1')).partId).toBe('PT1');
  await expect(first.getByTestId('divider-name')).toHaveText('Part One: High Water');
  await expect(view().getByTestId('divider')).toHaveCount(1);
});

test('IP-6 typing in the scene outline is one undo step per pause and two across a pause; a structural move right after typing is its own step', async () => {
  const seven = section('CH7');
  const was = await seven.inputValue();
  await seven.click();
  await seven.press('Meta+ArrowDown');
  await seven.pressSequentially(' at dusk');
  await expect(view().getByTestId('scene-autosave')).toHaveText('Saved');
  await seven.pressSequentially(' again');
  await expect(view().getByTestId('scene-autosave')).toHaveText('Saved');
  await expect.poll(async () => (await stored()).text).toContain('Rain in Guangzhou at dusk again');
  await undo();
  await expect(notice()).toHaveText('Undid: Typed in the scene outline');
  await expect(seven).toHaveValue(`${was} at dusk`);
  await expect.poll(async () => (await stored()).text).not.toContain('again');
  await undo();
  await expect(seven).toHaveValue(was);
  await expect.poll(async () => (await stored()).text).not.toContain('at dusk');
  await redo();
  await redo();
  await expect(seven).toHaveValue(`${was} at dusk again`);
  await undo();
  await undo();
  await expect(seven).toHaveValue(was);
  // Typing, then at once the line moved: two steps, undone one at a time.
  const breaks = (await stored()).breaks;
  await seven.click();
  await seven.press('Meta+ArrowDown');
  await seven.pressSequentially(' x');
  await boundary('CH7', 'CH8').getByTestId('boundary-grip').focus();
  await page.keyboard.press('ArrowDown');
  await expect.poll(async () => (await stored()).breaks.CH8).toBe(breaks.CH8! + 1);
  await undo();
  await expect(notice()).toHaveText('Undid: Moved the line between Rain in Guangzhou and Noor');
  await expect.poll(async () => (await stored()).breaks.CH8).toBe(breaks.CH8);
  await expect(seven).toHaveValue(`${was} x`);
  await undo();
  await expect(notice()).toHaveText('Undid: Typed in the scene outline');
  await expect(seven).toHaveValue(was);
});

test('IP-6 Cmd+Z inside the scene box with unsaved typing undoes the typing first, then the recorded typing step', async () => {
  // The longest pause the settings allow, so the second run is still unsaved when Cmd+Z comes.
  await invoke('settings.set', { numbers: { autosaveMs: 750 } });
  const history = async () => {
    const list = await (await changes(page)).locator('li').allTextContents();
    await page.getByTestId('top-changes').click();
    return list;
  };
  const listBefore = await history();
  const seven = section('CH7');
  const was = await seven.inputValue();
  const textBefore = (await stored()).text;
  await seven.click();
  await seven.press('Meta+ArrowDown');
  await seven.pressSequentially(' one');
  await expect(view().getByTestId('scene-autosave')).toHaveText('Saved');
  await expect.poll(async () => (await stored()).text).toContain('Rain in Guangzhou one');
  // Typed on the other side of the pause: Chromium could join both runs as one native step.
  await seven.pressSequentially(' two');
  await seven.press('Meta+z');
  await expect(seven).toHaveValue(`${was} one`);
  await expect(seven).toBeFocused();
  await expect(view().getByTestId('scene-autosave')).toHaveText('Saved');
  expect((await stored()).text).toContain('Rain in Guangzhou one');
  expect((await stored()).text).not.toContain(' two');
  // The second Cmd+Z is the recorded typing step.
  await seven.press('Meta+z');
  await expect(seven).toHaveValue(was);
  await expect.poll(async () => (await stored()).text).toBe(textBefore);
  await expect(notice()).toHaveText('Undid: Typed in the scene outline');
  // Past the longest autosave wait, no reverse "Typed" step has been recorded.
  await page.waitForTimeout(1000);
  const listAfter = await history();
  const done = (l: string[]) => l.filter((t) => !t.startsWith('Undone: '));
  expect(listAfter[0]).toBe('Undone: Typed in the scene outline');
  expect(listAfter.filter((t) => t.startsWith('Undone: '))).toEqual([
    'Undone: Typed in the scene outline',
  ]);
  expect(done(listAfter)).toEqual(done(listBefore));
  await invoke('settings.set', { numbers: { autosaveMs: 500 } });
});

test('IP-6 a chapter bar drag or a keyboard move right after typing closes the typing step first, so each is its own step', async () => {
  const six = section('CH6');
  const was = await six.inputValue();
  const order = await chapterIds();
  // From the keyboard: type, then at once move the bar down.
  await six.click();
  await six.press('Meta+ArrowDown');
  await six.pressSequentially(' y');
  await bar('CH6').focus();
  await page.keyboard.press('ArrowDown');
  await expect.poll(chapterIds).toEqual(['CH1', 'CH2', 'CH3', 'CH4', 'CH5', 'CH7', 'CH6', 'CH8']);
  await expect(six).toHaveValue(`${was} y`);
  await undo();
  await expect(notice()).toHaveText('Undid: Moved The Letter down');
  await expect.poll(chapterIds).toEqual(order);
  await expect(six).toHaveValue(`${was} y`);
  await undo();
  await expect(notice()).toHaveText('Undid: Typed in the scene outline');
  await expect(six).toHaveValue(was);
  await expect.poll(async () => (await stored()).text).not.toContain(' y');
  // By pointer: type, then at once drag the bar below the next one.
  await six.click();
  await six.press('Meta+ArrowDown');
  await six.pressSequentially(' z');
  const target = await box(bar('CH7'));
  await dragBar('CH6', { y: target.y + target.height * 0.75 });
  await expect.poll(chapterIds).toEqual(['CH1', 'CH2', 'CH3', 'CH4', 'CH5', 'CH7', 'CH6', 'CH8']);
  await expect(six).toHaveValue(`${was} z`);
  await undo();
  await expect(notice()).toHaveText('Undid: Moved The Letter');
  await expect.poll(chapterIds).toEqual(order);
  await expect(six).toHaveValue(`${was} z`);
  await undo();
  await expect(notice()).toHaveText('Undid: Typed in the scene outline');
  await expect(six).toHaveValue(was);
  await expect.poll(async () => (await stored()).text).not.toContain(' z');
});

test('IP-13 Parts under the track lists every part, renames in place in step with the divider, edits a part summary, and New part is one step', async () => {
  const bp = view().getByTestId('outline-parts');
  await expect(bp.locator('summary')).toHaveText('Parts');
  await bp.locator('summary').click();
  await expect(bp.getByTestId('bp-part-title')).toHaveText([
    'Part One: High Water',
    'Part Two: The Letter',
  ]);
  const two = bp.locator('[data-testid="bp-part"][data-part="PT2"]');
  await fillEditable(two.getByTestId('bp-part-title'), 'The Letter Comes');
  await expect(boundary('CH4', 'CH5').getByTestId('divider-name')).toHaveText('The Letter Comes');
  await undo();
  await expect(boundary('CH4', 'CH5').getByTestId('divider-name')).toHaveText(
    'Part Two: The Letter',
  );
  await expect(two.getByTestId('bp-part-title')).toHaveText('Part Two: The Letter');
  // The summary is the rich text box; Cmd+Enter saves it.
  await two.getByTestId('bp-part-summary').locator('.editable-text').click();
  await page.keyboard.press('Meta+a');
  await page.keyboard.type('Iris reads the letter.');
  await page.keyboard.press('Meta+Enter');
  await expect
    .poll(async () => (await invoke('entry.get', { collection: 'parts', id: 'PT2' })).entry.summary)
    .toBe('Iris reads the letter.');
  await undo();
  await expect
    .poll(async () => (await invoke('entry.get', { collection: 'parts', id: 'PT2' })).entry.summary)
    .toBe('A secret comes out.');
  // New part takes the part template and the next number.
  await bp.getByTestId('bp-new-part').click();
  await expect(bp.getByTestId('bp-part')).toHaveCount(3);
  await expect(bp.getByTestId('bp-part-title').last()).toHaveText('Part 3');
  await undo();
  await expect(bp.getByTestId('bp-part')).toHaveCount(2);
  await bp.locator('summary').click();
});

test('IP-14 a new chapter takes its title from the template in settings', async () => {
  await invoke('settings.set', { templates: { chapterTitle: 'A chapter to name' } });
  const ids = await chapterIds();
  await view().getByTestId('new-chapter').click();
  await expect(view().getByTestId('chapter-bar')).toHaveCount(ids.length + 1);
  await expect(view().getByTestId('chapter-bar').last().getByTestId('chapter-title')).toHaveText(
    'A chapter to name',
  );
  await undo();
  await expect(view().getByTestId('chapter-bar')).toHaveCount(ids.length);
  await invoke('settings.set', { templates: { chapterTitle: 'New chapter' } });
});

test("CU-2 A42 a community and the story year's decade list the lines that apply", async () => {
  await rail(page, 'Cultural data').click();
  const view = page.getByTestId('culture-view');
  const line = (id: string) => view.locator(`.cu-line[data-id="${id}"]`);
  await view.getByLabel('Community', { exact: true }).selectOption({ label: 'Guangzhou' });
  const was = (await invoke('storyTime.get', {})).time;
  await invoke('storyTime.set', { time: { year: 2025 } });
  await expect(view.getByTestId('culture-heading')).toHaveText('Guangzhou in the 2020s');
  await expect(line('CU1').getByTestId('line-text-text')).toHaveText('Mid-Autumn mooncakes');
  await expect(line('CU1').getByTestId('line-note-text')).toHaveText(/lotus seed mooncakes/);
  await expect(line('CU2')).toHaveCount(0);
  await invoke('storyTime.set', { time: { year: 2083 } });
  await expect(view.getByTestId('culture-heading')).toHaveText('Guangzhou in the 2080s');
  await expect(line('CU2').getByTestId('line-note-text')).toHaveText(/Printed mooncakes/);
  await expect(line('CU1')).toHaveCount(0);
  await invoke('storyTime.set', { time: { year: 1975 } });
  await expect(view.locator('.cu-line')).toHaveCount(0);
  await invoke('storyTime.set', { time: was });
});

test('PC-1 the place tree nests places and shows each description for the year', async () => {
  // Portland is a place in the fixture; the district nests inside it.
  await invoke('entry.create', {
    collection: 'places',
    data: {
      title: 'Pearl District',
      parentId: 'PLC1',
      descriptions: [
        { startYear: null, endYear: 2034, text: 'Warehouses by the river.' },
        { startYear: 2035, endYear: null, text: 'Stilt houses above the waterline.' },
      ],
    },
  });
  await rail(page, 'Place tree').click();
  const view = page.getByTestId('places-view');
  await view.getByLabel('Year').fill('2000');
  const child = view.locator('li[data-depth="1"]').filter({ hasText: 'Pearl District' });
  await expect(view.locator('li[data-place="PLC2"]')).toHaveAttribute('data-depth', '1');
  await expect(child).toHaveCount(1);
  await expect(child.getByTestId('place-description')).toContainText('Warehouses by the river.');
  await view.getByLabel('Year').fill('2050');
  await expect(child.getByTestId('place-description')).toContainText('Stilt houses');
  // A43: a picked place opens its editor in place, under its row, and Close puts it away.
  const name = child.getByRole('button', { name: 'Edit Pearl District', exact: true });
  await name.click();
  await expect(name).toHaveAttribute('aria-expanded', 'true');
  const placeEditor = child.getByTestId('place-editor').getByTestId('editor');
  await expect(placeEditor.getByRole('heading', { name: 'Pearl District' })).toBeVisible();
  await expect(page.getByTestId('inspector')).toHaveCount(0);
  await placeEditor.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(view.getByTestId('place-editor')).toHaveCount(0);
  await expect(name).toBeFocused();
});

test('GL-1 a term that breaks the language system is flagged and listed, and the setting changes that', async () => {
  await invoke('entry.create', {
    collection: 'glossaryTerms',
    data: {
      title: '广东',
      characters: '广东',
      language: 'mandarin',
      romanization: 'gwong2dung1',
    },
  });
  await rail(page, 'Romanization').click();
  const view = page.getByTestId('romanization-view');
  await expect(view.getByTestId('romanization-flagged')).toContainText('gwong2dung1');
  await expect(view.getByTestId('romanization-flagged')).toContainText(
    'does not follow Hanyu Pinyin',
  );
  await view.getByTestId('romanization-systems-mandarin-text').click();
  await view
    .getByLabel('Romanization system for Mandarin', { exact: true })
    .selectOption({ label: 'Jyutping' });
  // Under Jyutping the Pinyin terms are the ones flagged, and gwong2dung1 is not.
  const flagged = view.getByTestId('romanization-flagged');
  await expect(flagged).toContainText('does not follow Jyutping');
  await expect(flagged).not.toContainText('gwong2dung1');
  await view.getByTestId('romanization-systems-mandarin-text').click();
  await view
    .getByLabel('Romanization system for Mandarin', { exact: true })
    .selectOption({ label: 'Hanyu Pinyin' });
  await expect(view.getByTestId('romanization-flagged')).toBeVisible();
  await sectionList(page, 'Glossary');
  await page.getByTestId('entry-list').getByRole('button', { name: /^广东/ }).click();
  await expect(page.getByTestId('editor').getByTestId('warning-count')).toBeVisible();
  await expect(field(page.getByTestId('editor'), 'romanization')).toContainText(
    'does not follow Hanyu Pinyin',
  );
});

test('GL-3 EX-4 a name with a term links to it; a run with no term offers Add to glossary, which opens the term on Your words', async () => {
  await rail(page, 'Characters').click();
  await page
    .getByTestId('entry-list')
    .getByRole('button', { name: /^Iris Hale-Zhou/ })
    .click();
  const run = page.locator('.char-name').getByTestId('zh').first();
  await run.click();
  await expect(page.getByTestId('editor').getByRole('heading', { name: '晓曦' })).toBeVisible();

  await invoke('entry.create', {
    collection: 'characters',
    data: {
      title: 'Wen Test',
      names: { full: 'Wen Test', chinese: '文测' },
      birth: { year: 1990 },
    },
  });
  await rail(page, 'Characters').click();
  await page
    .getByTestId('entry-list')
    .getByRole('button', { name: /^Wen Test/ })
    .click();
  const bare = page.locator('.char-name').getByTestId('zh').first();
  await expect(bare).not.toHaveAttribute('data-term', /.+/);
  await bare.focus();
  const tip = bare.getByRole('tooltip');
  await expect(tip).toBeVisible();
  await expect(tip).toContainText('Not in the glossary yet.');
  await tip.getByRole('button', { name: 'Add to glossary' }).click();
  // EX-4: the new term opens on the words screen's Your words, its editor under its row.
  await expect(page.getByTestId('words-tab-yours')).toHaveAttribute('aria-selected', 'true');
  const termEditor = page.getByTestId('glossary-table').getByTestId('term-editor');
  await expect(termEditor.getByRole('heading', { name: '文测' })).toBeVisible();
  await expect(page.getByTestId('editor').getByRole('heading', { name: '文测' })).toBeVisible();
  await expect
    .poll(async () =>
      (await invoke('entry.list', { collection: 'glossaryTerms', trash: 'exclude' })).entries.some(
        (t) => t.entry.characters === '文测',
      ),
    )
    .toBe(true);
});

test('GL-3 hovering a glossary name in the place tree shows its romanization and meaning', async () => {
  await invoke('entry.create', {
    collection: 'places',
    data: { title: '月饼街' },
  });
  await rail(page, 'Place tree').click();
  const run = page.getByTestId('places-view').getByTestId('zh').first();
  await run.hover();
  await expect(run.getByRole('tooltip')).toContainText('yuèbǐng: mooncake');
});

test('GL-3 the editor shows a Meaning control on a title with Chinese and a preview of a long text field, both with the glossary meaning on focus', async () => {
  await invoke('entry.create', {
    collection: 'places',
    data: { title: '晓曦的信', body: '她写了晓曦和月饼。\n\n第二段。' },
  });
  await sectionList(page, 'Places');
  await page
    .getByTestId('entry-list')
    .getByRole('button', { name: /晓曦\s*的信/ })
    .click();
  const editor = page.getByTestId('editor');
  await expect(editor.getByRole('heading', { name: /晓曦\s*的信/ })).toBeVisible();
  // The title field: a small Meaning control shows the card on keyboard focus.
  const title = field(editor, 'title');
  const meaning = title.getByTestId('zh-meaning');
  const card = title.getByRole('tooltip');
  await expect(card).toBeHidden();
  await meaning.focus();
  await expect(card).toBeVisible();
  await expect(card).toContainText('晓曦: xiǎoxī, dawn light');
  await expect(card).toContainText('的信: not in the glossary yet');
  // The long text field keeps its rich text box (A44) and adds a read-only preview with focusable runs.
  const body = field(editor, 'body');
  await expect(body.getByRole('textbox')).toHaveText(/晓曦和月饼/);
  const preview = body.getByTestId('zh-preview');
  await expect(preview).toBeVisible();
  await expect(preview.locator('p')).toHaveCount(2);
  const run = preview.locator('[data-term="GL1"]');
  await expect(run.locator('.zh-chars')).toHaveText('晓曦');
  await run.focus();
  await expect(run.getByRole('tooltip')).toBeVisible();
  await expect(run.getByRole('tooltip')).toHaveText('xiǎoxī: dawn light');
  await preview.locator('[data-term="GL5"]').focus();
  await expect(preview.locator('[data-term="GL5"]').getByRole('tooltip')).toHaveText(
    'yuèbǐng: mooncake',
  );
  // A field with no Chinese shows neither.
  await expect(field(editor, 'sourceNote').getByTestId('zh-preview')).toHaveCount(0);
  await expect(field(editor, 'sourceNote').getByTestId('zh-meaning')).toHaveCount(0);
});

test('GL-3 the glossary table shows the meaning of Chinese on hover and focus', async () => {
  // Glossary table.
  await rail(page, 'Glossary table').click();
  const table = page.getByTestId('glossary-table');
  const row = table.locator('tr[data-term="GL5"]');
  await expect(row).toContainText('yuèbǐng');
  await expect(row).toContainText('mooncake');
  const chars = row.getByTestId('zh').first();
  await chars.focus();
  await expect(chars.getByRole('tooltip')).toHaveText('yuèbǐng: mooncake');
  await chars.blur();
  await chars.hover();
  await expect(chars.getByRole('tooltip')).toBeVisible();
  await page.mouse.move(0, 0);

  // A43: Edit opens the term in a row right under its own, the width of the table.
  const edit = row.getByRole('button', { name: /^Edit / });
  await edit.click();
  await expect(edit).toHaveAttribute('aria-expanded', 'true');
  const under = row.locator('xpath=following-sibling::tr[1]');
  await expect(under.getByTestId('term-editor').getByTestId('editor')).toHaveAttribute(
    'data-entry-id',
    'GL5',
  );
  await under.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(table.getByTestId('term-editor')).toHaveCount(0);

  // A42: the culture lines are plain fields, so the meaning shows on the glossary table and in text, not there.
});

test('GL-1 a system with no checker shows a visible note on the Romanization screen and flags nothing', async () => {
  const { item } = await invoke('lists.addItem', {
    listId: 'romanizationSystems',
    label: 'Wade-Giles',
    parentId: null,
  });
  await rail(page, 'Romanization').click();
  const view = page.getByTestId('romanization-view');
  await expect(view.getByTestId('romanization-no-checker')).toHaveCount(0);
  await view.getByTestId('romanization-systems-mandarin-text').click();
  await view
    .getByLabel('Romanization system for Mandarin', { exact: true })
    .selectOption({ label: 'Wade-Giles' });
  await expect(view.getByTestId('romanization-no-checker')).toHaveText(
    'No checker for this system; terms are not flagged',
  );
  expect(
    (await invoke('romanization.get', {})).languages.find((l) => l.id === 'mandarin')?.systemId,
  ).toBe(item.id);
  await view.getByTestId('romanization-systems-mandarin-text').click();
  await view
    .getByLabel('Romanization system for Mandarin', { exact: true })
    .selectOption({ label: 'Hanyu Pinyin' });
  await expect(view.getByTestId('romanization-no-checker')).toHaveCount(0);
});
