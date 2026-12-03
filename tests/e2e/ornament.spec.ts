import { expect, test } from '@playwright/test';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import type { Invoke } from '../helpers/t5';
import { readFixture } from '../helpers/loadFixture';
import { fileDb, invokeVia, launch, rail, screenTab, seedFixture } from './helpers';
import type { TestDb } from './helpers';

/**
 * EX-5 the ornament layer per imprint and EX-9 the press and disabled states, read from the
 * computed styles of the real screens over the fixture novel.
 */
let db: TestDb;
let app: ElectronApplication;
let page: Page;
let invoke: Invoke;

const SLUG = 'ornament';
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
  await invoke('bible.create', { slug: SLUG, name: 'Ornament' });
  await invoke('bible.open', { slug: SLUG });
  await expect(page.getByTestId('workspace')).toBeVisible();
  for (const c of Object.keys(fixture)) {
    if (c === 'lists' || !fixture[c]?.length) continue;
    await seedFixture(
      invoke,
      fixture[c]!.map((d) => ({ collection: c as never, data: strip(d) })),
    );
  }
  // A chapter with its manuscript text (only the importer writes it) and a scene note of two paragraphs.
  await seedFixture(invoke, [
    {
      collection: 'chapters',
      data: {
        ...strip(fixture.chapters!.find((c) => c._id === 'CH8')!),
        _id: 'CH9',
        title: 'Tide',
        readingOrder: 9,
        manuscriptText: 'The tide came in over the seawall.\nIris counted the gulls.\nNo one came.',
      },
    },
  ]);
  await invoke('entry.update', {
    collection: 'chapters',
    id: 'CH6',
    patch: { sceneNote: 'Iris climbs to the attic at night.\n\nThe box is lighter than it looks.' },
  });
  await invoke('storyTime.set', {
    time: { year: 2045, chapterId: 'CH6', strandId: 'CH6-present' },
  });
  await page.reload();
  await expect(page.getByTestId('rail')).toBeVisible();
});

test.afterAll(async () => {
  await invoke?.('settings.set', { imprint: 'saga' }).catch(() => undefined);
  await app?.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
});

async function imprint(name: 'saga' | 'fantasy' | 'poetry'): Promise<void> {
  await invoke('settings.set', { imprint: name });
  await expect(page.locator('html')).toHaveAttribute('data-imprint', name);
}

async function desk(): Promise<Locator> {
  await page.getByTestId('top-relevant').click();
  const view = page.getByTestId('relevant-view');
  await expect(view.getByTestId('relevant-strand')).toHaveCount(1);
  return view;
}

const pseudo = (loc: Locator, which: '::before' | '::after' | '::first-letter') =>
  loc.evaluate((el, w) => {
    const s = getComputedStyle(el, w);
    return {
      content: s.content,
      display: s.display,
      color: s.color,
      fontSize: s.fontSize,
      fontFamily: s.fontFamily,
      height: s.height,
      background: s.backgroundColor,
      clipPath: s.clipPath,
      pointerEvents: s.pointerEvents,
      position: s.position,
    };
  }, which);

/**
 * The text a pseudo-element lays out, as the page draws it: a counter's number, not the
 * counter() the computed style reports. Read from a DOM snapshot over the DevTools protocol.
 */
async function drawn(loc: Locator, which: 'before' | 'after'): Promise<string | null> {
  // Held on the window, not marked in the DOM: ProseMirror puts back any change inside its box.
  await loc.evaluate((el) => {
    (window as unknown as { ornamentProbe: Element }).ornamentProbe = el;
  });
  const cdp = await page.context().newCDPSession(page);
  try {
    const held = await cdp.send('Runtime.evaluate', { expression: 'window.ornamentProbe' });
    const { node } = await cdp.send('DOM.describeNode', { objectId: held.result.objectId! });
    const snap = await cdp.send('DOMSnapshot.captureSnapshot', { computedStyles: [] });
    const str = (i: number) => (i >= 0 ? snap.strings[i]! : '');
    for (const doc of snap.documents) {
      const { nodes, layout } = doc;
      const host = nodes.backendNodeId!.indexOf(node.backendNodeId);
      if (host < 0) continue;
      const pseudoAt = new Map<number, string>();
      nodes.pseudoType?.index.forEach((n, k) => pseudoAt.set(n, str(nodes.pseudoType!.value[k]!)));
      const mine = new Set<number>();
      nodes.parentIndex!.forEach((parent, n) => {
        if (parent === host && pseudoAt.get(n) === which) mine.add(n);
      });
      if (mine.size === 0) return null;
      nodes.parentIndex!.forEach((parent, n) => {
        if (mine.has(parent)) mine.add(n);
      });
      return layout.nodeIndex.map((n, k) => (mine.has(n) ? str(layout.text[k]!) : '')).join('');
    }
    return null;
  } finally {
    await cdp.detach();
  }
}

const tokenColour = (name: string) =>
  page.evaluate((n) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${n})`;
    document.body.append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  }, name);

/** The text column of a box: its inner width less its padding, against 62ch in its own font. */
const column = (loc: Locator) =>
  loc.evaluate((el) => {
    const s = getComputedStyle(el);
    const probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;width:62ch;font:inherit;visibility:hidden';
    el.append(probe);
    const measure = probe.getBoundingClientRect().width;
    probe.remove();
    const text = el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
    return { text, measure, margin: parseFloat(s.paddingLeft) };
  });

test('EX-5 poetry draws line numbers in the margin of the manuscript pane and the rich text boxes', async () => {
  await imprint('poetry');
  const ink3 = await tokenColour('--ink-3');

  // The rich text box of the scene note on the desk: one number per paragraph, in the margin.
  const view = await desk();
  const note = view.getByTestId('scene-note').locator('.rich-text-input');
  const paras = note.locator(':scope > p');
  await expect(paras).toHaveCount(2);
  const second = await pseudo(paras.nth(1), '::before');
  expect(await drawn(paras.nth(1), 'before')).toBe('2');
  expect(second.color).toBe(ink3);
  expect(second.fontSize).toBe('12px');
  expect(second.pointerEvents).toBe('none');
  expect(await drawn(paras.nth(0), 'before')).toBe('1');
  // The number hangs left of the text, inside the box's own margin, never over the text.
  const textLeft = await paras.nth(1).evaluate((el) => el.getBoundingClientRect().left);
  const box = await note.evaluate((el) => el.getBoundingClientRect().left);
  const numberRight = await paras.nth(1).evaluate((el) => {
    const s = getComputedStyle(el, '::before');
    const host = el.closest('.rich-text-input')!.getBoundingClientRect().left;
    return host + parseFloat(s.left) + parseFloat(s.width);
  });
  expect(numberRight).toBeLessThanOrEqual(textLeft);
  expect(numberRight).toBeGreaterThan(box);
  const rich = await column(note);
  expect(rich.margin).toBe(48); // space-7
  expect(rich.text).toBeLessThanOrEqual(rich.measure + 1);

  // The manuscript pane on Continuity: each line its number, the list marker gone.
  await screenTab(page, 'Continuity checker', 'Manuscript');
  const ms = page.getByTestId('manuscript-view');
  await ms.locator('[data-chapter="CH9"]').click();
  const text = ms.getByTestId('ms-text');
  const lines = text.locator('li');
  await expect(lines).toHaveCount(3);
  expect(await drawn(lines.nth(1), 'before')).toBe('2');
  expect((await pseudo(lines.nth(2), '::before')).color).toBe(ink3);
  expect(await text.evaluate((el) => getComputedStyle(el).listStyleType)).toBe('none');
  const pane = await column(text);
  expect(pane.margin).toBe(48); // space-7
  expect(pane.text).toBeLessThanOrEqual(pane.measure + 1);

  // Saga draws none of it, and the boxes keep their own padding.
  await imprint('saga');
  expect(await drawn(lines.nth(1), 'before')).toBeNull();
  expect(await text.evaluate((el) => getComputedStyle(el).listStyleType)).toBe('decimal');
});

test("EX-5 poetry puts an asterism between the desk's sections", async () => {
  await imprint('poetry');
  const view = await desk();
  const strand = view.getByTestId('relevant-strand');
  const sections = strand.locator(':scope > section');
  expect(await sections.count()).toBeGreaterThan(2);
  // The first section has none above it; every later one has one in the gap above it.
  expect((await pseudo(sections.nth(0), '::before')).content).toBe('none');
  const ornament = await tokenColour('--ornament');
  for (let i = 1; i < (await sections.count()); i++) {
    const mark = await pseudo(sections.nth(i), '::before');
    expect(mark.content).toBe('"⁂"');
    expect(mark.color).toBe(ornament);
    expect(mark.fontSize).toBe('15px');
    expect(mark.pointerEvents).toBe('none');
  }
  // The asterism sits in its own room, above the section's heading, never over it.
  const characters = strand.locator('[data-testid="sel-group"][data-kind="characters"]');
  const gap = await characters.evaluate((el) => {
    const top = el.getBoundingClientRect().top;
    const heading = el.querySelector('h4')!.getBoundingClientRect().top;
    return heading - top;
  });
  expect(gap).toBeGreaterThanOrEqual(22 + 16);

  // The lectern's sections take it too.
  await view.getByTestId('open-lectern').click();
  const lectern = page.getByTestId('lectern');
  await expect(lectern).toBeVisible();
  await expect(lectern.getByTestId('lectern-people')).toBeVisible();
  const secs = lectern.locator('.lectern-sec');
  expect(await secs.count()).toBeGreaterThan(1);
  expect((await pseudo(secs.nth(0), '::before')).content).toBe('none');
  expect((await pseudo(secs.nth(1), '::before')).content).toBe('"⁂"');
  // Its verse blocks hang their numbers too.
  const people = lectern.getByTestId('lectern-people').locator('li');
  expect(await drawn(people.nth(1), 'before')).toBe('2');
  await page.keyboard.press('Escape');
  await expect(lectern).toHaveCount(0);
});

test('EX-5 fantasy rules the screen title and sets the drop initial one size up; saga rules the section headings', async () => {
  await imprint('fantasy');
  const view = await desk();
  const ornament = await tokenColour('--ornament');
  const title = view.locator('.desk-title > h2');
  const rule = await pseudo(title, '::after');
  expect(rule.content).toBe('""');
  expect(rule.background).toBe(ornament);
  expect(rule.height).toBe('10px');
  expect(rule.clipPath).toContain('polygon');
  expect(rule.pointerEvents).toBe('none');
  const initial = await pseudo(title, '::first-letter');
  expect(initial.fontSize).toBe('56px');
  expect(await title.evaluate((el) => getComputedStyle(el).fontSize)).toBe('36px');
  expect(initial.fontFamily).toBe(await title.evaluate((el) => getComputedStyle(el).fontFamily));
  expect(initial.color).toBe(await title.evaluate((el) => getComputedStyle(el).color));
  // The ornament sits below the text: the title keeps space-2 between its line and the rule.
  expect(await title.evaluate((el) => parseFloat(getComputedStyle(el).paddingBottom))).toBe(18);
  // No rule under a section heading in fantasy.
  const heading = view.locator('[data-testid="sel-group"][data-kind="characters"] > h4');
  expect((await pseudo(heading, '::after')).content).toBe('none');
  // A list screen's title wears it too.
  await rail(page, 'Characters').click();
  const list = page.locator('.list-head > h2').first();
  await expect(list).toBeVisible();
  expect((await pseudo(list, '::after')).content).toBe('""');
  expect((await pseudo(list, '::first-letter')).fontSize).toBe('56px');

  // Family saga: a 1px rule in ornament under each section heading, none under the title.
  await imprint('saga');
  await desk();
  const under = await pseudo(heading, '::after');
  expect(under.content).toBe('""');
  expect(under.height).toBe('1px');
  expect(under.background).toBe(await tokenColour('--ornament'));
  expect(under.pointerEvents).toBe('none');
  expect(await heading.evaluate((el) => parseFloat(getComputedStyle(el).paddingBottom))).toBe(9);
  expect((await pseudo(title, '::after')).content).toBe('none');
  expect((await pseudo(title, '::first-letter')).fontSize).toBe('36px');
});

test('EX-5 under prefers-contrast more no ornament shows', async () => {
  const view = await desk();
  const strand = view.getByTestId('relevant-strand');
  const title = view.locator('.desk-title > h2');
  const heading = strand.locator('[data-testid="sel-group"][data-kind="characters"] > h4');
  const later = strand.locator(':scope > section').nth(1);
  const para = strand.getByTestId('scene-note').locator('.rich-text-input > p').nth(1);
  const places: [Locator, '::before' | '::after'][] = [
    [title, '::after'],
    [heading, '::after'],
    [later, '::before'],
    [para, '::before'],
  ];
  const shown = async () => {
    let n = 0;
    for (const [loc, which] of places) if ((await pseudo(loc, which)).content !== 'none') n++;
    return n;
  };
  await page.emulateMedia({ forcedColors: 'none', contrast: 'more' });
  try {
    for (const name of ['saga', 'fantasy', 'poetry'] as const) {
      await imprint(name);
      expect(await shown(), name).toBe(0);
      expect((await pseudo(title, '::first-letter')).fontSize).toBe('36px');
    }
    // The room kept for the margin goes with the numbers.
    const box = strand.getByTestId('scene-note').locator('.rich-text-input');
    expect(await box.evaluate((el) => getComputedStyle(el).paddingLeft)).toBe('10px');
  } finally {
    await page.emulateMedia({ forcedColors: 'none', contrast: 'no-preference' });
  }
  // Back at ordinary contrast poetry draws them again.
  expect(await shown()).toBe(2);
  await imprint('saga');
});

test('EX-9 a disabled button keeps its colour at 45% and a pressed button darkens by color-mix', async () => {
  await desk();
  const off = page.locator('.btn:disabled:visible').first();
  await expect(off).toBeVisible();
  const look = (loc: Locator) =>
    loc.evaluate((el) => {
      const s = getComputedStyle(el);
      return { opacity: s.opacity, color: s.color, bg: s.backgroundColor, cursor: s.cursor };
    });
  const disabled = await look(off);
  expect(disabled.opacity).toBe('0.45');
  expect(disabled.cursor).toBe('default');
  // The same button enabled has the same colour and fill: only the opacity says it is off.
  const enabled = await off.evaluate((el) => {
    el.removeAttribute('disabled');
    const s = getComputedStyle(el);
    const out = { opacity: s.opacity, color: s.color, bg: s.backgroundColor };
    el.setAttribute('disabled', '');
    return out;
  });
  expect(enabled.opacity).toBe('1');
  expect(enabled.color).toBe(disabled.color);
  expect(enabled.bg).toBe(disabled.bg);

  // Press: mouse down on a button lays 6% ink over its resting fill, in either theme.
  const btn = page.getByTestId('open-lectern');
  const fill = (loc: Locator) =>
    loc.evaluate((el) => {
      const s = getComputedStyle(el);
      return `${s.backgroundColor} ${s.backgroundImage}`;
    });
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    const rest = await fill(btn);
    const b = (await btn.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    const pressed = await fill(btn);
    const image = await btn.evaluate((el) => getComputedStyle(el).backgroundImage);
    // Move off before letting go, so the press is not a click.
    await page.mouse.move(b.x + b.width / 2, b.y - 200);
    await page.mouse.up();
    expect(pressed, theme).not.toBe(rest);
    expect(image, theme).toContain('linear-gradient');
    // The layer is the ink token at 6%.
    const ink = await tokenColour('--ink');
    const inkAt6 = await page.evaluate(() => {
      const probe = document.createElement('span');
      probe.style.color = 'color-mix(in oklab, var(--ink) 6%, transparent)';
      document.body.append(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    });
    expect(ink).not.toBe(inkAt6);
    expect(image, theme).toContain(inkAt6);
  }
  await expect(page.getByTestId('lectern')).toHaveCount(0);
  await page.evaluate(() => document.documentElement.removeAttribute('data-theme'));
});
