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

/** The asterism as the page lays it out: one asterisk, a line break, two with an en space. */
const ASTERISM = '*\n*\u2002*';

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
    // Three asterisks set as an asterism, two under one, in the display face at the title size.
    expect(await drawn(sections.nth(i), 'before')).toBe(ASTERISM);
    expect(mark.color).toBe(ornament);
    expect(mark.fontSize).toBe('24px');
    expect(mark.fontFamily).toBe(
      await page.evaluate(() => {
        const probe = document.createElement('span');
        probe.style.fontFamily = 'var(--font-display)';
        document.body.append(probe);
        const f = getComputedStyle(probe).fontFamily;
        probe.remove();
        return f;
      }),
    );
    expect(mark.pointerEvents).toBe('none');
  }
  // The asterism sits in its own room, above the section's heading, never over it.
  const characters = strand.locator('[data-testid="sel-group"][data-kind="characters"]');
  const gap = await characters.evaluate((el) => {
    const top = el.getBoundingClientRect().top;
    const heading = el.querySelector('h4')!.getBoundingClientRect().top;
    return heading - top;
  });
  expect(gap).toBeGreaterThanOrEqual(24 + 16);

  // The lectern's sections take it too.
  await view.getByTestId('open-lectern').click();
  const lectern = page.getByTestId('lectern');
  await expect(lectern).toBeVisible();
  await expect(lectern.getByTestId('lectern-people')).toBeVisible();
  const secs = lectern.locator('.lectern-sec');
  expect(await secs.count()).toBeGreaterThan(1);
  expect((await pseudo(secs.nth(0), '::before')).content).toBe('none');
  expect(await drawn(secs.nth(1), 'before')).toBe(ASTERISM);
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
  // The ornament hangs below the text, space-2 under its line, in room the title row holds.
  expect(await title.evaluate((el) => parseFloat(getComputedStyle(el).paddingBottom))).toBe(0);
  expect(
    await title.evaluate((el) => parseFloat(getComputedStyle(el.parentElement!).paddingBottom)),
  ).toBe(18);
  const ruleTop = await title.evaluate((el) => {
    const s = getComputedStyle(el, '::after');
    return el.getBoundingClientRect().bottom - parseFloat(s.bottom) - parseFloat(s.height);
  });
  expect(ruleTop).toBe(await title.evaluate((el) => el.getBoundingClientRect().bottom + 8));
  // Nothing beside the title moves: the chip, the lectern button and the title sit where saga has them.
  const row = async () => ({
    title: (await title.boundingBox())!.y,
    chip: (await view.getByTestId('desk-writing-now').boundingBox())!.y,
    lectern: (await view.getByTestId('open-lectern').boundingBox())!.y,
  });
  const fantasyRow = await row();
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
  expect(await row()).toEqual(fantasyRow);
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
  type Which = '::before' | '::after';
  /** Every place the layer draws, on every screen that has one; how many show a mark. */
  const shown = async (): Promise<number> => {
    let n = 0;
    const count = async (loc: Locator, which: Which) => {
      if ((await pseudo(loc, which)).content !== 'none') n++;
    };
    const view = await desk();
    const strand = view.getByTestId('relevant-strand');
    await count(view.locator('.desk-title > h2'), '::after');
    await count(
      strand.locator('[data-testid="sel-group"][data-kind="characters"] > h4'),
      '::after',
    );
    await count(strand.locator(':scope > section').nth(1), '::before');
    await count(
      strand.getByTestId('scene-note').locator('.rich-text-input > p').nth(1),
      '::before',
    );
    // The lectern: the asterism between its sections and the numbers on its verse.
    await view.getByTestId('open-lectern').click();
    const lectern = page.getByTestId('lectern');
    await expect(lectern.getByTestId('lectern-people')).toBeVisible();
    await count(lectern.locator('.lectern-sec').nth(1), '::before');
    await count(lectern.getByTestId('lectern-people').locator('li').nth(1), '::before');
    await page.keyboard.press('Escape');
    await expect(lectern).toHaveCount(0);
    // The manuscript pane's line numbers.
    await screenTab(page, 'Continuity checker', 'Manuscript');
    const ms = page.getByTestId('manuscript-view');
    await ms.locator('[data-chapter="CH9"]').click();
    await count(ms.getByTestId('ms-text').locator('li').nth(1), '::before');
    // A list screen's title.
    await rail(page, 'Characters').click();
    const list = page.locator('.list-head > h2').first();
    await expect(list).toBeVisible();
    await count(list, '::after');
    expect((await pseudo(list, '::first-letter')).fontSize).toBe('36px');
    return n;
  };
  await page.emulateMedia({ forcedColors: 'none', contrast: 'more' });
  try {
    for (const name of ['saga', 'fantasy', 'poetry'] as const) {
      await imprint(name);
      expect(await shown(), name).toBe(0);
    }
    // The room kept for the margin goes with the numbers.
    const box = (await desk()).getByTestId('scene-note').locator('.rich-text-input');
    expect(await box.evaluate((el) => getComputedStyle(el).paddingLeft)).toBe('10px');
  } finally {
    await page.emulateMedia({ forcedColors: 'none', contrast: 'no-preference' });
  }
  // Back at ordinary contrast poetry draws its five again: two asterisms and three numbers.
  expect(await shown()).toBe(5);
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
  // Both reads happen in one frame with transitions off, so a colour transition still
  // running under load (the 120ms hover ease) cannot make the two reads differ.
  const pair = await off.evaluate((el) => {
    const was = (el as HTMLElement).style.transition;
    (el as HTMLElement).style.transition = 'none';
    const read = () => {
      const s = getComputedStyle(el);
      return { opacity: s.opacity, color: s.color, bg: s.backgroundColor };
    };
    const off = read();
    el.removeAttribute('disabled');
    const on = read();
    el.setAttribute('disabled', '');
    (el as HTMLElement).style.transition = was;
    return { off, on };
  });
  const enabled = pair.on;
  expect(pair.off.opacity).toBe('0.45');
  expect(enabled.opacity).toBe('1');
  expect(enabled.color).toBe(pair.off.color);
  expect(enabled.bg).toBe(pair.off.bg);

  // Press: mouse down on a button lays 6% ink over its resting fill, in either theme.
  const btn = page.getByTestId('open-lectern');
  const fill = (loc: Locator) =>
    loc.evaluate((el) => {
      const s = getComputedStyle(el);
      return `${s.backgroundColor} ${s.backgroundImage}`;
    });
  const theme0 = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    const rest = await fill(btn);
    const b = (await btn.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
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
    await page.mouse.down();
    // Under load the :active style lands a frame or two after the press: wait for it.
    const image = () => btn.evaluate((el) => getComputedStyle(el).backgroundImage);
    await expect.poll(() => fill(btn), { message: theme }).not.toBe(rest);
    await expect.poll(image, { message: theme }).toContain('linear-gradient');
    await expect.poll(image, { message: theme }).toContain(inkAt6);
    // Move off before letting go, so the press is not a click.
    await page.mouse.move(b.x + b.width / 2, b.y - 200);
    await page.mouse.up();
  }
  await expect(page.getByTestId('lectern')).toHaveCount(0);
  await page.evaluate((v) => {
    if (v === null) document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', v);
  }, theme0);
});
