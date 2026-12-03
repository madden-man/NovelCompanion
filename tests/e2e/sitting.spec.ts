import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { readFixture } from '../helpers/loadFixture';
import type { Invoke } from '../helpers/t5';
import { openBackstory } from '../../src/renderer/src/workspace/backstory/nav';
import { lastSittingLine } from '../../src/shared/domain/sitting';
import { changes, fileDb, invokeVia, launch, rail, seedFixture } from './helpers';
import type { TestDb } from './helpers';

/**
 * A60 (EX-2): This sitting counts the sitting's steps, each step shows its
 * time and opens its entry, the counts are noted in the bible's `sittings`
 * document, and the desk shows the last sitting at the next open. Nothing is
 * shown or asked on close (SL-1).
 */
let db: TestDb;
let app: ElectronApplication;
let page: Page;
let invoke: Invoke;

const SLUG = 'sitting';
const OTHER = 'sitting-two';
const QUESTION = 'Does Iris keep the letter?';
const fixture = readFixture();

test.describe.configure({ mode: 'serial' });

function strip(d: Record<string, unknown>): Record<string, unknown> {
  const { createdAt: _c, modifiedAt: _m, ...rest } = d;
  return rest;
}

/** A theme token as the page computes it, in the form `getComputedStyle` gives colours. */
async function token(name: string): Promise<string> {
  return page.evaluate((n) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${n})`;
    document.body.append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  }, name);
}

async function openBible(): Promise<void> {
  await invoke('bible.open', { slug: SLUG });
  await expect(page.getByTestId('workspace')).toBeVisible();
}

test.beforeAll(async () => {
  test.setTimeout(300_000);
  db = fileDb();
  ({ app, page } = await launch(db));
  invoke = invokeVia(page);
  await invoke('bible.create', { slug: OTHER, name: 'Second sitting' });
  await invoke('bible.create', { slug: SLUG, name: 'Sitting' });
  await openBible();
  const order = ['customSections', ...Object.keys(fixture).filter((c) => c !== 'customSections')];
  for (const c of order) {
    if (c === 'lists' || !fixture[c]?.length) continue;
    await seedFixture(
      invoke,
      fixture[c]!.map((d) => ({ collection: c as never, data: strip(d) })),
    );
  }
  await invoke('entry.create', {
    collection: 'openQuestions',
    data: { title: QUESTION, question: QUESTION },
  });
  // A fresh window on the seeded bible: its sitting starts now, with nothing changed.
  await page.reload();
  await expect(page.getByTestId('workspace')).toBeVisible();
});

test.afterAll(async () => {
  await app?.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
});

const popover = () => page.getByTestId('changes-popover');
const summary = () => popover().getByTestId('sitting-summary');
const SINCE = /^Since \d\d:\d\d: /;
const THREE = '1 moment added, 1 chapter changed, 1 question decided';

async function closePopover(): Promise<void> {
  if ((await page.getByTestId('top-changes').getAttribute('aria-expanded')) === 'true') {
    await page.keyboard.press('Escape');
  }
  await expect(popover()).toHaveCount(0);
}

let momentId = '';

test('EX-2 This sitting lists the steps newest first with their times and counts them', async () => {
  // Nothing yet: one short line and no count.
  const empty = await changes(page);
  await expect(empty.locator('li')).toHaveText(['Nothing changed yet.']);
  await expect(popover().getByRole('heading')).toHaveText('This sitting');
  await expect(summary()).toHaveCount(0);
  await closePopover();

  // A moment made on Backstory.
  await rail(page, 'Backstory').click();
  await expect(page.getByTestId('backstory-grid')).toBeVisible();
  await page.evaluate(openBackstory, 'H5');
  await page.getByTestId('backstory-view').getByRole('button', { name: 'Add a moment' }).click();
  const dialog = page.getByTestId('moment-dialog');
  await expect(dialog).toBeVisible();
  momentId = (await dialog.getAttribute('data-id')) ?? '';
  expect(momentId).not.toBe('');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // A chapter's scene note on the desk.
  await page
    .getByTestId('top-writing')
    .selectOption({ label: "Chapter 1: The Archivist's Door, present (2075)" });
  await rail(page, 'Desk').click();
  const note = page
    .locator('[data-testid="relevant-strand"][data-strand="CH1-present"]')
    .getByTestId('scene-note');
  await note.getByLabel('What happens in this scene').fill('Iris opens the archive door.');
  await expect(note.getByTestId('autosave')).toHaveText('Saved');

  // A question decided on its card.
  await rail(page, 'Questions').click();
  const card = page
    .getByTestId('questions-list')
    .getByTestId('question-card')
    .filter({ has: page.getByTestId('question-title-text').filter({ hasText: QUESTION }) });
  await card.getByRole('button', { name: 'Decide' }).click();
  await expect(
    card.getByTestId('question-decision').locator('[contenteditable="true"]'),
  ).toBeFocused();
  await page.keyboard.type('She keeps it.');
  await page.keyboard.press('Enter');
  await expect(card).toHaveAttribute('data-state', 'decided');

  const history = await changes(page);
  await expect(summary()).toHaveText(new RegExp(`${SINCE.source}${THREE}$`));
  // Newest first, each with its time before its label (the label stays the row's text).
  await expect(history.locator('li')).toHaveText([
    `Changed Decision on ${QUESTION}`,
    /^Changed What happens in this scene on /,
    /^Created a moment for /,
  ]);
  for (const time of await history
    .locator('li')
    .evaluateAll((rows) => rows.map((r) => getComputedStyle(r, '::before').content))) {
    expect(time).toMatch(/^"\d\d:\d\d"$/);
  }
  // The summary is body in ink-2; the time is caption.
  await expect(summary()).toHaveCSS('font-size', '15px');
  await expect(summary()).toHaveCSS('color', await token('--ink-2'));
  expect(
    await history
      .locator('li')
      .first()
      .evaluate((r) => getComputedStyle(r, '::before').fontSize),
  ).toBe('12px');
  await closePopover();
});

test('EX-2 a step opens its entry', async () => {
  const history = await changes(page);
  await history.getByRole('button', { name: /^Created a moment for / }).click();
  await expect(popover()).toHaveCount(0);
  await expect(page.getByTestId('backstory-view')).toBeVisible();
  await expect(page.getByTestId('moment-dialog')).toHaveAttribute('data-id', momentId);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('moment-dialog')).toHaveCount(0);
});

test('EX-2 an undone step leaves the count', async () => {
  await page.getByTestId('top-undo').click();
  const history = await changes(page);
  await expect(history.locator('li.redo')).toHaveText([`Undone: Changed Decision on ${QUESTION}`]);
  await expect(summary()).toHaveText(
    new RegExp(`${SINCE.source}1 moment added, 1 chapter changed$`),
  );
  await closePopover();
  await page.getByTestId('top-redo').click();
  await changes(page);
  await expect(summary()).toHaveText(new RegExp(`${SINCE.source}${THREE}$`));
  await closePopover();
});

test('EX-2 the desk shows the last sitting at the next open', async () => {
  // Straight after the redo: the switch notes what is still waiting before it leaves.
  const menu = () => page.getByTestId('bible-menu');
  await page.getByTestId('bible-menu-button').click();
  await menu().getByRole('button', { name: 'Second sitting' }).click();
  await expect(page.getByTestId('current-bible')).toHaveText('Second sitting');
  // A bible with no sitting kept shows no line.
  await expect(page.getByTestId('relevant-view')).toBeVisible();
  await expect(page.getByTestId('last-sitting')).toHaveCount(0);
  await page.getByTestId('bible-menu-button').click();
  await menu().getByRole('button', { name: 'Sitting' }).first().click();
  await expect(page.getByTestId('current-bible')).toHaveText('Sitting');

  const { last } = await invoke('sitting.last', {});
  expect(last?.counts).toEqual({
    'added moments': 1,
    'changed chapters': 1,
    'decided openQuestions': 1,
  });
  const line = page.getByTestId('last-sitting');
  await expect(line).toHaveText(lastSittingLine(last, new Date())!);
  await expect(line).toHaveText(new RegExp(`^Last sitting, \\w+ \\d+ \\w+: ${THREE}\\.$`));
  await expect(line).toHaveCSS('color', await token('--ink-2'));
  // The new sitting has changed nothing yet.
  await changes(page);
  await expect(page.getByTestId('undo-history').locator('li')).toHaveText(['Nothing changed yet.']);
  await closePopover();
});

test('EX-2 SL-1 closing writes nothing new and asks nothing', async () => {
  test.setTimeout(120_000);
  const line = page.getByTestId('last-sitting');
  const shown = await line.textContent();
  const note = page
    .locator('[data-testid="relevant-strand"][data-strand="CH1-present"]')
    .getByTestId('scene-note');
  await note.getByLabel('What happens in this scene').fill('Iris locks the archive door.');
  await expect(note.getByTestId('autosave')).toHaveText('Saved');
  await expect
    .poll(async () => (await invoke('sitting.last', {})).last?.counts, { timeout: 10_000 })
    .toEqual({ 'changed chapters': 1 });
  const before = (await invoke('sitting.last', {})).last;
  // The desk's line is about the sitting before: it does not follow this one.
  await rail(page, 'Questions').click();
  await rail(page, 'Desk').click();
  await expect(line).toHaveText(shown!);
  const started = Date.now();
  const closed = new Promise<void>((resolve) => app.process().once('exit', () => resolve()));
  await app.evaluate(({ app: electron }) => electron.quit()).catch(() => undefined);
  await closed;
  // The page only flushed and answered: nothing held the window open to ask.
  expect(Date.now() - started).toBeLessThan(1_500);
  ({ app, page } = await launch(db));
  invoke = invokeVia(page);
  await openBible();
  expect((await invoke('sitting.last', {})).last).toEqual(before);
  await expect(page.getByTestId('last-sitting')).toHaveText(
    /^Last sitting, \w+ \d+ \w+: 1 chapter changed\.$/,
  );
});

test('EX-2 a change made just before the window closes is noted as it closes', async () => {
  test.setTimeout(120_000);
  const before = (await invoke('sitting.last', {})).last;
  const note = page
    .locator('[data-testid="relevant-strand"][data-strand="CH1-present"]')
    .getByTestId('scene-note');
  await note.getByLabel('What happens in this scene').fill('Iris leaves the archive door open.');
  await expect(note.getByTestId('autosave')).toHaveText('Saved');
  // Well inside the two seconds between notes: the close request notes it.
  const closed = new Promise<void>((resolve) => app.process().once('exit', () => resolve()));
  await app.evaluate(({ app: electron }) => electron.quit()).catch(() => undefined);
  await closed;
  ({ app, page } = await launch(db));
  invoke = invokeVia(page);
  await openBible();
  const { last } = await invoke('sitting.last', {});
  expect(last?.counts).toEqual({ 'changed chapters': 1 });
  expect(last?.startedAt).not.toBe(before?.startedAt);
});

test('EX-2 typing not yet saved when the window closes is saved, then noted with its step', async () => {
  test.setTimeout(120_000);
  const before = (await invoke('sitting.last', {})).last;
  const text = 'Iris writes on the archive door.';
  const note = page
    .locator('[data-testid="relevant-strand"][data-strand="CH1-present"]')
    .getByTestId('scene-note');
  await note.getByLabel('What happens in this scene').fill(text);
  // No wait for Saved: the close flush saves it and records its step, and the note follows.
  const closed = new Promise<void>((resolve) => app.process().once('exit', () => resolve()));
  await app.evaluate(({ app: electron }) => electron.quit()).catch(() => undefined);
  await closed;
  ({ app, page } = await launch(db));
  invoke = invokeVia(page);
  await openBible();
  expect((await invoke('entry.get', { collection: 'chapters', id: 'CH1' })).entry.sceneNote).toBe(
    text,
  );
  const { last } = await invoke('sitting.last', {});
  expect(last?.startedAt).not.toBe(before?.startedAt);
  expect(last?.counts).toEqual({ 'changed chapters': 1 });
});
