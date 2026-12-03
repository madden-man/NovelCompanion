import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import type { Invoke } from '../helpers/t5';
import { readFixture } from '../helpers/loadFixture';
import { fileDb, invokeVia, launch, rail, seedFixture } from './helpers';
import type { TestDb } from './helpers';

/**
 * EX-3, EX-4: the words screen's tabs. Your words holds the glossary and the
 * romanization systems; Sound scans a poem.
 */

let db: TestDb;
let app: ElectronApplication;
let page: Page;
let invoke: Invoke;

const SLUG = 'words';
const fixture = readFixture();

test.describe.configure({ mode: 'serial' });

function strip(d: Record<string, unknown>): Record<string, unknown> {
  const { createdAt: _c, modifiedAt: _m, ...rest } = d;
  return rest;
}

const screen = () => page.getByTestId('writing-tools-screen');

test.beforeAll(async () => {
  db = fileDb();
  ({ app, page } = await launch(db));
  invoke = invokeVia(page);
  const { bibles } = await invoke('bible.list', {});
  if (!bibles.some((b) => b.id === SLUG))
    await invoke('bible.create', { slug: SLUG, name: 'Words' });
  await invoke('bible.open', { slug: SLUG });
  await expect(page.getByTestId('workspace')).toBeVisible();
  const held = await invoke('entry.list', { collection: 'glossaryTerms', trash: 'exclude' });
  if (held.entries.length === 0) {
    await seedFixture(invoke, [
      ...(fixture.glossaryTerms ?? []).map((d) => ({
        collection: 'glossaryTerms' as const,
        data: strip(d),
      })),
      {
        collection: 'glossaryTerms',
        data: {
          _id: 'GLC1',
          title: '饮茶',
          characters: '饮茶',
          romanization: 'jam2 caa4',
          language: 'cantonese',
          meaning: 'morning tea',
        },
      },
    ]);
  }
});

test.afterAll(async () => {
  await app?.close();
});

test('EX-4 Your words holds the glossary and romanization; the Language filter narrows the table', async () => {
  await rail(page, 'Writing tools').click();
  // The tabs are Your words, Look up, Sound, and the screen opens on Your words.
  await expect(screen().getByRole('tab')).toHaveText(['Your words', 'Look up', 'Sound']);
  await expect(screen().getByTestId('words-tab-yours')).toHaveAttribute('aria-selected', 'true');
  const table = screen().getByTestId('glossary-table');
  await expect(table).toBeVisible();
  await expect(screen().getByTestId('romanization-systems')).toBeVisible();
  await expect(screen().getByTestId('romanization-systems-mandarin')).toBeVisible();
  const rows = table.locator('tbody tr[data-term]');
  await expect(rows).toHaveCount(6);

  // Everything first, then one chip per language among the terms, in the list's order.
  const filter = screen().getByTestId('glossary-language');
  await expect(filter).toContainText('Language');
  const chips = filter.getByRole('button');
  await expect(chips).toHaveText(['Everything', 'Mandarin', 'Cantonese']);
  await expect(chips.first()).toHaveAttribute('aria-pressed', 'true');

  await filter.getByRole('button', { name: 'Cantonese' }).click();
  await expect(filter.getByRole('button', { name: 'Cantonese' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(chips.first()).toHaveAttribute('aria-pressed', 'false');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveAttribute('data-term', 'GLC1');

  await filter.getByRole('button', { name: 'Mandarin' }).click();
  await expect(rows).toHaveCount(5);
  await expect(table.locator('tr[data-term="GLC1"]')).toHaveCount(0);

  await filter.getByRole('button', { name: 'Everything' }).click();
  await expect(rows).toHaveCount(6);

  // The tabs walk with the arrow keys, Home and End, as Cultural data's do.
  await screen().getByTestId('words-tab-yours').focus();
  await page.keyboard.press('ArrowRight');
  await expect(screen().getByTestId('words-tab-lookup')).toBeFocused();
  await expect(screen().getByTestId('writing-tools')).toBeVisible();
  await page.keyboard.press('End');
  await expect(screen().getByTestId('words-tab-sound')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Home');
  await expect(screen().getByTestId('words-tab-yours')).toBeFocused();
  await expect(table).toBeVisible();
  // The Look up menu leaves out the syllables kind, which is the scan's.
  await screen().getByTestId('words-tab-lookup').click();
  await expect(screen().getByRole('combobox', { name: 'Look up' })).not.toContainText('Syllables');
});

test('EX-4 Cultural data has three tabs and no glossary', async () => {
  await rail(page, 'Cultural data').click();
  const culture = page.getByTestId('cultural-data');
  await expect(culture.getByRole('tab')).toHaveText(['Communities', 'Eras', 'Places']);
  await expect(culture.getByTestId('glossary-table')).toHaveCount(0);
  await culture.getByRole('tab', { name: 'Places' }).click();
  await expect(culture).toHaveAttribute('data-tab', 'places');
  await expect(culture.getByTestId('glossary-table')).toHaveCount(0);
});
