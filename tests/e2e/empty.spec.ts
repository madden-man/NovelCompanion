import { expect, test } from '@playwright/test';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import type { Invoke } from '../helpers/t5';
import { openBackstory } from '../../src/renderer/src/workspace/backstory/nav';
import { changes, fileDb, invokeVia, launch, rail, screenTab } from './helpers';

/**
 * A60 (EX-8): on a fresh bible every empty screen says what is missing in
 * one sentence and, where the screen can add it, offers one primary button
 * beside the sentence that does what the screen's own add does.
 */
let app: ElectronApplication;
let page: Page;
let invoke: Invoke;

const SLUG = 'empty';

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  ({ app, page } = await launch(fileDb()));
  invoke = invokeVia(page);
  await invoke('bible.create', { slug: SLUG, name: 'Empty' });
  await invoke('bible.open', { slug: SLUG });
  await expect(page.getByTestId('workspace')).toBeVisible();
});

test.afterAll(async () => {
  await app?.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
});

/** The empty state whose sentence reads `sentence`: the sentence in ink-2 and its one button. */
async function expectEmpty(
  scope: Locator,
  sentence: string,
  action: string | null,
  /** The 240px entry list has no room beside the sentence: the button wraps under it. */
  narrow = false,
): Promise<Locator | null> {
  const line = scope.locator('.empty-state-sentence', { hasText: sentence }).first();
  await expect(line).toHaveText(sentence);
  const state = line.locator('xpath=..');
  const ink2 = await page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--ink-2)';
    document.body.append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  });
  await expect(line).toHaveCSS('color', ink2);
  const buttons = state.getByRole('button');
  if (action === null) {
    await expect(buttons).toHaveCount(0);
    return null;
  }
  await expect(buttons).toHaveCount(1);
  await expect(buttons).toHaveText(action);
  await expect(buttons).toHaveClass(/\bprimary\b/);
  // Beside the sentence: on its line, to its right (in a narrow list, just under it).
  const [a, b] = [await line.boundingBox(), await buttons.boundingBox()];
  if (narrow) {
    expect(b!.y).toBeGreaterThanOrEqual(a!.y + a!.height - 1);
    expect(b!.y - (a!.y + a!.height)).toBeLessThan(24);
    return buttons;
  }
  expect(Math.abs(a!.y + a!.height / 2 - (b!.y + b!.height / 2))).toBeLessThan(12);
  expect(b!.x).toBeGreaterThan(a!.x + a!.width - 1);
  return buttons;
}

test('EX-8 every empty screen says what is missing and offers its one action', async () => {
  test.setTimeout(180_000);
  // This sitting, before anything changed.
  const pop = await changes(page);
  await expectEmpty(pop, 'Nothing changed yet.', null);
  await page.keyboard.press('Escape');

  // Characters: the empty state carries the one New character; the head's waits.
  await rail(page, 'Characters').click();
  const list = page.locator('.ws-list');
  await expectEmpty(list, 'No characters yet.', 'New character', true);
  await expect(list.getByRole('button', { name: 'New character' })).toHaveCount(1);

  // Continuity, Manuscript: chapters are made on the Outline, so the button opens it.
  await screenTab(page, 'Continuity', 'Manuscript');
  const open = await expectEmpty(
    page.getByTestId('manuscript-view'),
    'No chapters yet.',
    'Open the outline',
  );
  await open!.click();
  await expect(page.getByTestId('outline-parts')).toBeVisible();

  // Outline, Parts: Add a part makes the first part, as New part does.
  const parts = page.getByTestId('outline-parts');
  await parts.locator('summary').click();
  const addPart = await expectEmpty(parts, 'No parts yet.', 'Add a part');
  await expect(parts.getByRole('button', { name: 'New part' })).toHaveCount(0);
  await addPart!.click();
  await expect(parts.getByTestId('bp-part')).toHaveCount(1);
  await expect(parts.locator('.empty-state')).toHaveCount(0);
  await expect(parts.getByRole('button', { name: 'New part' })).toHaveCount(1);

  // Questions: New question beside the sentence opens the new question's form, and it saves.
  await rail(page, 'Questions').click();
  const view = page.getByTestId('questions-view');
  const ask = await expectEmpty(view, 'No questions yet.', 'New question');
  // One New question on the empty screen: the head's waits until there is a question.
  await expect(view.getByRole('button', { name: 'New question' })).toHaveCount(1);
  await ask!.click();
  const form = view.getByTestId('question-new').getByTestId('new-entry');
  await form.locator('[data-field="title"] > input').fill('Who keeps the key?');
  await form.getByRole('button', { name: /^Create/ }).click();
  await expect(view.getByTestId('questions-list')).toContainText('Who keeps the key?');
  await expect(view.getByTestId('questions-empty')).toHaveCount(0);

  // Cultural data: communities and places.
  await rail(page, 'Cultural data').click();
  const culture = page.getByTestId('culture-view');
  const addCommunity = await expectEmpty(culture, 'No communities yet.', 'Add a community');
  await addCommunity!.click();
  await expect(culture.getByTestId('community-select-new').locator('input')).toBeFocused();
  await page.keyboard.press('Escape');
  await screenTab(page, 'Cultural data', 'Places');
  const places = page.getByTestId('places-view');
  const addPlace = await expectEmpty(places, 'No places yet.', 'Add a place');
  await addPlace!.click();
  await expect(places.getByPlaceholder('Name of a new place')).toBeFocused();

  // Writing tools: Your words and Sound.
  await screenTab(page, 'Writing tools', 'Your words');
  const glossary = page.getByTestId('writing-tools-screen').getByTestId('glossary-table');
  const languages =
    (await invoke('lists.get', {})).lists.find((l) => l._id === 'languages')?.items.length ?? 0;
  const newTerm = await expectEmpty(
    glossary,
    'No glossary terms yet.',
    languages ? 'New term' : null,
  );
  if (newTerm) {
    await newTerm.click();
    await expect(glossary.getByPlaceholder('Characters of a new term')).toBeFocused();
  }
  await screenTab(page, 'Writing tools', 'Sound');
  await expectEmpty(page.getByTestId('sound-scan'), 'No lines yet.', null);

  // Backstory: a person with no moments, on their own timeline.
  const { entry: dawn } = await invoke('entry.create', {
    collection: 'characters',
    data: { title: 'Dawn Sullivan', names: { full: 'Dawn Sullivan' }, birth: { year: 2028 } },
  });
  await page.evaluate(openBackstory, dawn._id);
  const backstory = page.getByTestId('backstory-view');
  const addMoment = await expectEmpty(
    backstory,
    'No moments for Dawn Sullivan yet.',
    'Add a moment',
  );
  // One add on the screen: the head bar's gives way to the one beside the sentence.
  await expect(backstory.getByRole('button', { name: 'Add a moment' })).toHaveCount(1);
  await addMoment!.click();
  await expect
    .poll(async () =>
      (await invoke('entry.list', { collection: 'moments', trash: 'exclude' })).entries.map(
        (e) => e.entry.characterId,
      ),
    )
    .toEqual([dawn._id]);
  // The new moment opens in its dialog, as the head bar's add opens it.
  const dialog = page.getByTestId('moment-dialog');
  await expect(dialog).toBeVisible();
  await expect(async () => {
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0, { timeout: 500 });
  }).toPass();

  // The App menu: Backups and Lists.
  await rail(page, 'Backups').click();
  const backups = page.getByTestId('backups-view');
  const snapshots = (await invoke('snapshot.list', {})).snapshots.length;
  if (snapshots === 0) {
    const take = await expectEmpty(backups, 'No snapshots yet.', 'Take a snapshot');
    await expect(backups.getByRole('button', { name: 'Snapshot now' })).toHaveCount(0);
    await take!.click();
    await expect(backups.getByTestId('snapshot-row')).toHaveCount(1);
  }
  await rail(page, 'Lists').click();
  const lists = page.getByTestId('lists-view');
  const families = lists.locator('[data-list="families"]');
  // Lists has no add of its own for families or eras: the sentence alone.
  await expectEmpty(families, 'No families yet.', null);
  // A new bible has its default eras; with them in the trash the list is empty.
  for (const { entry } of (
    await invoke('entry.list', { collection: 'eraStates', trash: 'exclude' })
  ).entries) {
    await invoke('entry.delete', { collection: 'eraStates', id: entry._id });
  }
  const eras = lists.locator('[data-list="eraRanges"]');
  await expectEmpty(eras, 'No eras yet.', null);
});
