import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import type { Invoke } from '../helpers/t5';
import { readFixture } from '../helpers/loadFixture';
import { DATAMUSE_UNREACHABLE } from '../../src/main/words/datamuse';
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

type Answer = { kind: 'syllables' | 'rhymes'; word: string; syllables?: number; rhymes?: string[] };

/** EX-3: the Datamuse answers for this process: a count per word, rhymes per end word. */
async function stubWords(
  answers: Answer[],
  otherwise: 'empty' | 'unreachable' = 'empty',
): Promise<void> {
  await invoke('test.words', {
    answers: answers.map((a) => ({
      kind: a.kind,
      word: a.word,
      unreachable: false,
      results:
        a.kind === 'syllables'
          ? [{ word: a.word, score: 1, partsOfSpeech: [], syllables: a.syllables ?? null }]
          : (a.rhymes ?? []).map((w) => ({ word: w, score: 1, partsOfSpeech: [], syllables: 1 })),
    })),
    otherwise,
  });
}

test.beforeAll(async () => {
  db = fileDb();
  ({ app, page } = await launch(db));
  invoke = invokeVia(page);
  // EX-3: no row reaches Datamuse; every lookup is answered from the test table.
  await stubWords([]);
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

/** Written by hand: six syllables a line, rhymes mat and fat, sun and done, tree and sea, west and rest. */
const QUATRAINS = [
  'The cat sat on the mat',
  'The dog ran in the sun',
  'The rat was very fat',
  'The day was nearly done',
  '',
  'A bird sang in the tree',
  'The wind blew from the west',
  'The bee flew to the sea',
  'The sun went down to rest',
].join('\n');

async function openSound(): Promise<void> {
  await rail(page, 'Writing tools').click();
  await screen().getByTestId('words-tab-sound').click();
  await expect(screen().getByTestId('words-tab-sound')).toHaveAttribute('aria-selected', 'true');
}

test('EX-3 Sound scans typed lines: counts, letters and stanza patterns', async () => {
  await openSound();
  const poem = screen().getByLabel('Poem');
  await expect(poem).toHaveValue('');
  await expect(poem.locator('option').first()).toHaveText('Typed lines');
  const scan = screen().getByTestId('sound-scan');
  await expect(scan.getByTestId('sound-empty')).toHaveText('No lines yet.');
  const box = screen().getByTestId('sound-text');
  await expect(box).toHaveClass(/\bverse\b/);
  await box.fill(QUATRAINS);
  await expect(scan.getByTestId('sound-line')).toHaveText(QUATRAINS.split('\n').filter(Boolean));
  await expect(scan.getByTestId('sound-letter')).toHaveText([
    'A',
    'B',
    'A',
    'B',
    'C',
    'D',
    'C',
    'D',
  ]);
  await expect(scan.getByTestId('sound-count')).toHaveText(Array(8).fill('6'));
  await expect(scan.getByTestId('sound-count').first()).toHaveClass(/\bnumeral\b/);
  // The blank line is a thin row between the stanzas, and each stanza has its caption.
  await expect(scan.locator('tr.sound-blank')).toHaveCount(1);
  await expect(scan.getByTestId('sound-stanza-counts')).toHaveText(['6 6 6 6', '6 6 6 6']);
  await expect(scan.getByTestId('sound-stanza-pattern')).toHaveText(['ABAB', 'CDCD']);
  await expect(scan.getByTestId('sound-stanza').first()).toHaveClass(/\bcaption\b/);
  await expect(scan.getByTestId('sound-head')).toHaveText('Syllables, estimated');
  // The rhyme letter is a label in ink-2, never ink-3.
  const colours = await scan
    .getByTestId('sound-letter')
    .first()
    .evaluate((el) => {
      const probe = (v: string) => {
        const p = document.createElement('span');
        p.style.color = `var(${v})`;
        el.appendChild(p);
        const c = getComputedStyle(p).color;
        p.remove();
        return c;
      };
      return { letter: getComputedStyle(el).color, ink2: probe('--ink-2'), ink3: probe('--ink-3') };
    });
  expect(colours.letter).toBe(colours.ink2);
  expect(colours.letter).not.toBe(colours.ink3);
  // A changed line scans again after the pause in typing.
  await box.fill(QUATRAINS.replace('The rat was very fat', 'The rat was very very fat'));
  await expect(scan.getByTestId('sound-count').nth(2)).toHaveText('8');
  await expect(scan.getByTestId('sound-stanza-counts').first()).toHaveText('6 6 8 6');
  // The typed lines stay for the sitting while the tabs change.
  await screen().getByTestId('words-tab-yours').click();
  await screen().getByTestId('words-tab-sound').click();
  await expect(screen().getByTestId('sound-text')).toHaveValue(/very very fat/);
});

test("EX-3 Sound scans a chapter's manuscript", async () => {
  const held = await invoke('entry.get', { collection: 'chapters', id: 'SND1' }).catch(() => null);
  if (!held) {
    await seedFixture(invoke, [
      { collection: 'parts', data: strip(fixture.parts!.find((p) => p._id === 'PT1')!) },
      {
        collection: 'chapters',
        data: {
          _id: 'SND1',
          title: 'Night Songs',
          partId: 'PT1',
          readingOrder: 1,
          strands: [
            {
              id: 'SND1-present',
              label: 'present',
              startYear: 2045,
              endYear: null,
              primary: true,
              povCharacterId: null,
              characterIds: [],
              placeIds: [],
            },
          ],
          manuscriptText:
            'The cat sat on the mat\nThe dog ran in the sun\n\nA *bird* sang in the tree\nThe bee flew to the sea',
        },
      },
    ]);
  }
  await openSound();
  const poem = screen().getByLabel('Poem');
  await expect(poem.locator('option')).toHaveText(['Typed lines', 'Chapter 1, Night Songs']);
  await poem.selectOption({ label: 'Chapter 1, Night Songs' });
  // The manuscript shows read only, with the lock, and no box to type in.
  await expect(screen().getByTestId('sound-text')).toHaveCount(0);
  await expect(screen().getByTestId('sound-locked')).toContainText('Manuscript text');
  const ms = screen().getByTestId('sound-manuscript');
  await expect(ms).toHaveText(
    'The cat sat on the mat\nThe dog ran in the sun\n\nA bird sang in the tree\nThe bee flew to the sea',
  );
  await expect(ms).toHaveClass(/\bverse\b/);
  expect(await ms.evaluate((el) => (el as HTMLElement).isContentEditable)).toBe(false);
  const scan = screen().getByTestId('sound-scan');
  await expect(scan.getByTestId('sound-line')).toHaveText([
    'The cat sat on the mat',
    'The dog ran in the sun',
    'A bird sang in the tree',
    'The bee flew to the sea',
  ]);
  await expect(scan.getByTestId('sound-stanza-pattern')).toHaveText(['AB', 'CC']);
  await expect(scan.getByTestId('sound-stanza-counts')).toHaveText(['6 6', '6 6']);
  // Back to the typed lines, which were kept.
  await poem.selectOption({ label: 'Typed lines' });
  await expect(screen().getByTestId('sound-text')).toHaveValue(/very very fat/);
});

test('EX-3 Datamuse answers correct the counts and the head reads Syllables', async () => {
  // By hand: Datamuse counts fire as 2 where the estimate says 1, and gives through as a
  // perfect rhyme of blue, which the spelling alone does not see.
  await stubWords([
    { kind: 'syllables', word: 'fire', syllables: 2 },
    { kind: 'syllables', word: 'blue', syllables: 1 },
    { kind: 'syllables', word: 'through', syllables: 1 },
    { kind: 'rhymes', word: 'blue', rhymes: ['through', 'true'] },
    { kind: 'rhymes', word: 'through', rhymes: [] },
  ]);
  await openSound();
  await screen().getByLabel('Poem').selectOption({ label: 'Typed lines' });
  await screen().getByTestId('sound-text').fill('fire blue\nfire through');
  const scan = screen().getByTestId('sound-scan');
  await expect(scan.getByTestId('sound-count')).toHaveText(['3', '3']);
  await expect(scan.getByTestId('sound-letter')).toHaveText(['A', 'A']);
  await expect(scan.getByTestId('sound-stanza-counts')).toHaveText(['3 3']);
  await expect(scan.getByTestId('sound-stanza-pattern')).toHaveText(['AA']);
  await expect(scan.getByTestId('sound-head')).toHaveText('Syllables');
  await expect(scan.getByTestId('words-error')).toHaveCount(0);
});

test('EX-3 offline, Sound shows the estimates and the plain words', async () => {
  await stubWords([], 'unreachable');
  await openSound();
  await screen().getByLabel('Poem').selectOption({ label: 'Typed lines' });
  const box = screen().getByTestId('sound-text');
  await box.fill('The lamp is on the hill\nThe cup is on the sill');
  const scan = screen().getByTestId('sound-scan');
  await expect(scan.getByTestId('words-error')).toHaveText(DATAMUSE_UNREACHABLE);
  // The scan stands on the estimates, above which the plain words sit.
  await expect(scan.getByTestId('sound-count')).toHaveText(['6', '6']);
  await expect(scan.getByTestId('sound-letter')).toHaveText(['A', 'A']);
  await expect(scan.getByTestId('sound-head')).toHaveText('Syllables, estimated');
  expect(
    await scan
      .getByTestId('words-error')
      .evaluate(
        (el, table) => !!(el.compareDocumentPosition(table!) & Node.DOCUMENT_POSITION_FOLLOWING),
        await scan.locator('table').elementHandle(),
      ),
  ).toBe(true);
  // Back online, the words that failed are asked again and the plain words go.
  await stubWords([
    { kind: 'syllables', word: 'lamp', syllables: 1 },
    { kind: 'syllables', word: 'hill', syllables: 1 },
    { kind: 'syllables', word: 'cup', syllables: 1 },
    { kind: 'syllables', word: 'sill', syllables: 1 },
  ]);
  await box.fill('The lamp is on the hill\nThe cup is on the sill\n');
  await expect(scan.getByTestId('words-error')).toHaveCount(0);
  await expect(scan.getByTestId('sound-count')).toHaveText(['6', '6']);
});

test('EX-3 a bible switch ends the sitting: Words, another bible, Words again has no typed lines', async () => {
  await openSound();
  await screen().getByLabel('Poem').selectOption({ label: 'Typed lines' });
  await screen().getByTestId('sound-text').fill('The cat sat on the mat');
  await expect(screen().getByTestId('sound-line')).toHaveText(['The cat sat on the mat']);
  const { bibles } = await invoke('bible.list', {});
  if (!bibles.some((b) => b.id === 'words-other'))
    await invoke('bible.create', { slug: 'words-other', name: 'Words other' });
  // Sound is never opened in the other bible.
  await invoke('bible.open', { slug: 'words-other' });
  await expect(page.getByTestId('workspace')).toBeVisible();
  await invoke('bible.open', { slug: SLUG });
  await expect(page.getByTestId('workspace')).toBeVisible();
  await openSound();
  await expect(screen().getByLabel('Poem')).toHaveValue('');
  await expect(screen().getByTestId('sound-text')).toHaveValue('');
  await expect(screen().getByTestId('sound-empty')).toHaveText('No lines yet.');
});
