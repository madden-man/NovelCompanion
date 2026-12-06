import { expect, test } from '@playwright/test';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { MUSIC_SEAM } from '../../src/main/music/connect';
import type { MusicSeam } from '../../src/main/music/connect';
import type { FakeSpotifyInput } from '../../src/shared/ipcMusic';
import { POEMS_ID, POEMS_NAME } from '../../src/shared/domain/music/spotify';
import {
  CONNECT_SPOTIFY,
  NOT_PREMIUM_LINE,
  NO_CHAPTER_HEARD,
  NO_PLAYLISTS_CHOSEN,
  OPENING_SPOTIFY,
  connectedAs,
} from '../../src/shared/domain/music/lines';
import type { Invoke } from '../helpers/t5';
import { readFixture } from '../helpers/loadFixture';
import { fileDb, invokeVia, launch, rail, seedFixture } from './helpers';

/**
 * A61 (MU-2, MU-4 to MU-7, MU-9, MU-11): Music on the desk, in the built app,
 * hidden, against the fake Spotify `test.music` sets. The loopback sign-in is
 * played from the test through the seam on `globalThis` in main, as
 * `music-core.spec.ts` does; nothing reaches Spotify.
 */
let app: ElectronApplication;
let page: Page;
let invoke: Invoke;

test.describe.configure({ mode: 'serial' });

const SLUG = 'music';
const fixture = readFixture();

const songs = (prefix: string, albums: number) =>
  Array.from({ length: albums * 2 }, (_, i) => ({
    uri: `spotify:track:${prefix}${i}`,
    albumUri: `spotify:album:${prefix}${Math.floor(i / 2)}`,
    album: `Album ${prefix}${Math.floor(i / 2)}`,
    artist: 'Someone',
    imageUrl: `https://i.scdn.co/image/${prefix}${Math.floor(i / 2)}`,
  }));

const FAKE: FakeSpotifyInput = {
  account: { id: 'tommy', name: 'Tommy' },
  playlists: [
    { id: POEMS_ID, name: POEMS_NAME, snapshotId: 's1', total: 4 },
    { id: 'p-walk', name: 'walking', snapshotId: 's1', total: 14 },
    { id: 'p-rain', name: 'rain', snapshotId: 's1', total: 4 },
  ],
  items: { [POEMS_ID]: songs('p', 2), 'p-walk': songs('w', 7), 'p-rain': songs('r', 2) },
  devices: [{ id: 'mac-1', name: 'Some Mac', type: 'Computer' }],
  play: 'playing',
};

const ELSEWHERE = {
  albumUri: 'spotify:album:x9',
  album: 'Elsewhere',
  artist: 'Them',
  coverUrl: 'https://i.scdn.co/image/x9',
  isPlaying: true,
  contextUri: 'spotify:playlist:p-rain',
};

const seam = () =>
  app.evaluate(
    (_electron, name) => (globalThis as Record<string, unknown>)[name] as MusicSeam | undefined,
    MUSIC_SEAM,
  );

const music = () => page.getByTestId('top-music');
const popover = () => page.getByTestId('music-popover');
const settings = () => page.getByTestId('music-settings');
const tile = (album: string) =>
  popover().locator(`[data-testid="music-tile"][data-album="${album}"]`);
const cellOf = (album: string) =>
  popover()
    .getByTestId('music-cell')
    .filter({ has: page.locator(`[data-testid="music-tile"][data-album="${album}"]`) });

function strip(d: Record<string, unknown>): Record<string, unknown> {
  const { createdAt: _c, modifiedAt: _m, ...rest } = d;
  return rest;
}

/** A colour token as this element's theme resolves it. */
async function token(el: Locator, name: string): Promise<string> {
  return el.evaluate((node, v) => {
    const p = document.createElement('span');
    p.style.color = `var(${v})`;
    node.appendChild(p);
    const c = getComputedStyle(p).color;
    p.remove();
    return c;
  }, name);
}

async function openMusic(): Promise<void> {
  if ((await popover().count()) === 0) await music().click();
  await expect(popover()).toBeVisible();
}

async function closeMusic(): Promise<void> {
  if ((await popover().count()) > 0) await page.keyboard.press('Escape');
  await expect(popover()).toHaveCount(0);
}

async function openGrid(id: string): Promise<void> {
  await openMusic();
  if ((await popover().getByTestId('music-back').count()) > 0) {
    await popover().getByTestId('music-back').click();
  }
  await popover().locator(`[data-testid="music-playlist"][data-id="${id}"]`).click();
  await expect(popover().getByTestId('music-grid')).toBeVisible();
}

/** Every Web Animation started from now on, by the class of what moves. */
async function watchMotion(): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as {
      __animated: string[];
      __animate?: typeof Element.prototype.animate;
    };
    w.__animated = [];
    w.__animate ??= Element.prototype.animate;
    const real = w.__animate;
    Element.prototype.animate = function (this: Element, ...args: Parameters<Element['animate']>) {
      w.__animated.push(this.className);
      return real.apply(this, args);
    };
  });
}
const animated = () =>
  page.evaluate(() => (window as unknown as { __animated: string[] }).__animated);

/** The poll looks at once when the window comes to the front. */
async function lookNow(): Promise<void> {
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
}

test.beforeAll(async () => {
  ({ app, page } = await launch(fileDb()));
  invoke = invokeVia(page);
  await invoke('bible.create', { slug: SLUG, name: 'Music fixture' });
  await invoke('bible.open', { slug: SLUG });
  await expect(page.getByTestId('workspace')).toBeVisible();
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
  await invoke('test.music', { spotify: FAKE });
});

test.afterAll(async () => {
  await app?.close();
});

test('MU-4 unconnected, Music opens on the Spotify row and never leaves the app', async () => {
  await expect(music()).toHaveText('Music');
  await expect(music().locator('svg.icon')).toHaveCount(1);
  await expect(music()).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('top-music-cover')).toHaveCount(0);
  await music().click();
  await expect(popover()).toBeVisible();
  await expect(music()).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('dialog', { name: 'Music' })).toBeVisible();
  await expect(popover().getByTestId('music-connect')).toHaveText(CONNECT_SPOTIFY);
  await expect(popover().getByTestId('music-list')).toHaveCount(0);
  // Nothing was opened in place of the browser: Music never leaves the app by itself.
  expect((await seam())!.opened).toEqual([]);
  // Escape closes it and gives the focus back to Music.
  await page.keyboard.press('Escape');
  await expect(popover()).toHaveCount(0);
  await expect(music()).toBeFocused();
  // Music again closes it; a click away does too.
  await music().click();
  await expect(popover()).toBeVisible();
  await music().click();
  await expect(popover()).toHaveCount(0);
  await music().click();
  await page.getByTestId('top-bar').click({ position: { x: 4, y: 4 } });
  await expect(popover()).toHaveCount(0);
});

test('MU-9 Settings shows the Music group: Connect, then Connected as, the playlists with checkboxes, Read again disabled while reading, and the quiet line', async () => {
  await rail(page, 'Settings').click();
  await expect(settings()).toBeVisible();
  // After Phone.
  const after = await page.evaluate(() => {
    const phone = document.querySelector('[data-testid="phone-key-settings"]');
    const group = document.querySelector('[data-testid="music-settings"]');
    return !!phone && !!group && !!(phone.compareDocumentPosition(group) & 4);
  });
  expect(after).toBe(true);
  await expect(settings().getByRole('heading', { level: 3 })).toHaveText('Music');
  await expect(settings().getByRole('heading', { level: 4 })).toHaveText(['Spotify']);
  await expect(settings().getByTestId('music-connect')).toHaveText(CONNECT_SPOTIFY);
  await expect(settings().getByTestId('music-playlist-check')).toHaveCount(0);

  await settings().getByTestId('music-connect').click();
  await expect.poll(async () => (await seam())?.url ?? null).not.toBeNull();
  const s = (await seam())!;
  expect(s.opened[0]).toMatch(/^https:\/\/accounts\.spotify\.com\/authorize\?/);
  await fetch(`${s.url}?code=fake-code&state=${s.state}`);
  await expect(settings().getByTestId('music-account')).toHaveText(connectedAs('Tommy'));
  await expect(settings().getByTestId('music-disconnect')).toBeVisible();
  await expect(settings().getByTestId('music-connect')).toHaveCount(0);

  // The list was read on connect: every owned playlist with a checkbox, the poems ticked once by name.
  const checks = settings().getByTestId('music-playlist-check');
  await expect(checks).toHaveCount(3);
  await expect(settings().getByRole('heading', { level: 4 })).toHaveText(['Spotify', 'Playlists']);
  await expect(settings().locator(`[data-id="${POEMS_ID}"]`)).toBeChecked();
  await expect(settings().locator('[data-id="p-walk"]')).not.toBeChecked();
  await expect(settings().getByRole('checkbox', { name: 'walking' })).toBeVisible();
  // No counts anywhere.
  await expect(settings()).not.toContainText(/\d+ (songs|albums)/);
  await expect(settings().getByTestId('music-reading')).toHaveText('');

  // Read again: disabled while the quiet line reads, blank and enabled after.
  await page.evaluate(() => {
    const w = window as unknown as { __seen: { disabled: boolean; line: string }[] };
    w.__seen = [];
    const group = document.querySelector('[data-testid="music-settings"]')!;
    new MutationObserver(() => {
      const b = group.querySelector<HTMLButtonElement>('[data-testid="music-read-again"]');
      const l = group.querySelector('[data-testid="music-reading"]');
      if (b && l) w.__seen.push({ disabled: b.disabled, line: l.textContent ?? '' });
    }).observe(group, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  await invoke('test.music', {
    spotify: { ...FAKE, playlists: FAKE.playlists!.map((p) => ({ ...p, snapshotId: 's2' })) },
  });
  await settings().getByTestId('music-read-again').click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as { __seen: { disabled: boolean; line: string }[] }).__seen.some(
          (x) => x.disabled && x.line.startsWith('reading '),
        ),
      ),
    )
    .toBe(true);
  await expect(settings().getByTestId('music-reading')).toHaveText('');
  await expect(settings().getByTestId('music-read-again')).toBeEnabled();
  const seen = await page.evaluate(
    () => (window as unknown as { __seen: { disabled: boolean; line: string }[] }).__seen,
  );
  expect(seen.filter((x) => x.line.startsWith('reading ')).every((x) => x.disabled)).toBe(true);
  // The labels: headings in ink, the account and the quiet line in ink-2.
  const group = settings();
  await expect(group.getByRole('heading', { level: 4 }).first()).toHaveCSS(
    'color',
    await token(group, '--ink'),
  );
  await expect(group.getByTestId('music-account')).toHaveCSS(
    'color',
    await token(group, '--ink-2'),
  );
  await expect(group.getByTestId('music-reading')).toHaveCSS(
    'color',
    await token(group, '--ink-2'),
  );
  await expect(group.getByTestId('music-note')).toHaveClass(/\bcaption\b/);
});

test('MU-2 ticking a playlist reads it and its row joins the list; unticking keeps its covers', async () => {
  const walk = settings().locator('[data-id="p-walk"]');
  await walk.check();
  await expect(settings().getByTestId('music-reading')).toHaveText('');
  await openMusic();
  const row = popover().locator('[data-testid="music-playlist"][data-id="p-walk"]');
  await expect(row).toBeVisible();
  await expect(row.getByTestId('music-strip').locator('img')).toHaveCount(6);
  await closeMusic();
  await walk.uncheck();
  await openMusic();
  await expect(row).toHaveCount(0);
  await closeMusic();
  // Its shelf and covers stay on this Mac.
  const kept = await invoke('music.shelf', { playlistId: 'p-walk' });
  expect(kept.albums).toHaveLength(7);
  expect(kept.albums.every((a) => a.hasCover)).toBe(true);
  await walk.check();
  await openMusic();
  await expect(row.getByTestId('music-strip').locator('img')).toHaveCount(6);
  await closeMusic();
});

test('MU-4 Music in the top bar opens the popover on the list of chosen playlists with a strip of six covers, no counts, and a row opens the grid with Playlists going back', async () => {
  await rail(page, 'Characters').click();
  await openMusic();
  // Under the bar, right-aligned to Music, 380 wide, scrolling inside past 70vh.
  const bar = (await page.getByTestId('top-bar').boundingBox())!;
  const box = (await popover().boundingBox())!;
  const control = (await music().locator('xpath=..').boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
  expect(Math.abs(box.x + box.width - (control.x + control.width))).toBeLessThanOrEqual(1);
  expect(box.width).toBe(380);
  await expect(popover()).toHaveCSS('overflow-y', 'auto');
  await expect(popover()).toHaveCSS('border-radius', '10px');
  const list = popover().getByRole('navigation', { name: 'Playlists' });
  await expect(list).toBeVisible();
  const rows = list.getByTestId('music-playlist');
  await expect(rows).toHaveText([POEMS_NAME, 'walking']);
  for (const r of await rows.all()) {
    await expect(r.getByTestId('music-strip').locator('> *')).toHaveCount(6);
    await expect(r).not.toContainText(/\d/);
  }
  const name = rows.nth(1).locator('.title');
  await expect(name).toHaveCSS('font-size', '24px');
  // The strip's six cells and the grid's first six tiles are the same albums.
  const stripAlbums = await rows
    .nth(1)
    .locator('[data-strip-cell]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-strip-cell')));
  await watchMotion();
  await rows.nth(1).click();
  // The strip's six covers are dealt into the grid's first six places.
  await expect.poll(animated).toEqual(Array.from({ length: 6 }, () => 'music-cell'));
  const grid = popover().getByRole('group', { name: 'Albums' });
  await expect(grid).toBeVisible();
  await expect(popover().locator('.music-grid-name')).toHaveText('walking');
  const tiles = grid.getByTestId('music-tile');
  await expect(tiles).toHaveCount(7);
  await expect(tiles.first()).toHaveAccessibleName('Album w0, Someone');
  await expect(tiles.first()).toHaveText('');
  expect(
    await tiles.evaluateAll((els) => els.slice(0, 6).map((e) => e.getAttribute('data-album'))),
  ).toEqual(stripAlbums);
  const columns = await grid.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' '));
  expect(columns).toHaveLength(4);
  const t = (await tiles.first().boundingBox())!;
  expect(Math.abs(t.width - t.height)).toBeLessThanOrEqual(1);
  await expect(tiles.first()).toHaveCSS('border-radius', '6px');
  await expect(tiles.first().locator('img')).toHaveCount(1);
  await expect(popover().getByTestId('music-back')).toHaveText('Playlists');
  // The focus follows the screens: the way back as the grid opens, the row again on the list.
  await expect(popover().getByTestId('music-back')).toBeFocused();
  await popover().getByTestId('music-back').click();
  await expect(list).toBeVisible();
  await expect(rows.nth(1)).toBeFocused();
  // Escape from a field elsewhere on the page is that field's, never Music's.
  await page.getByRole('searchbox', { name: 'Search the bible' }).focus();
  await page.keyboard.press('Escape');
  await expect(popover()).toBeVisible();
  await music().focus();
  await closeMusic();
});

test('MU-5 a tile plays: aria-pressed, the ring, the small cover in the bar, the list marks the playlist', async () => {
  await openGrid('p-walk');
  await watchMotion();
  await page.evaluate(() => {
    const w = window as unknown as { __landing: boolean };
    w.__landing = false;
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="top-music-cover"][data-landing]'))
        w.__landing = true;
    }).observe(document.body, { subtree: true, childList: true, attributes: true });
  });
  await tile('spotify:album:w1').click();
  await expect(tile('spotify:album:w1')).toHaveAttribute('aria-pressed', 'true');
  // A copy of the cover flew to the small cover, which waited unseen for it.
  await expect.poll(animated).toContain('music-fly');
  expect(await page.evaluate(() => (window as unknown as { __landing: boolean }).__landing)).toBe(
    true,
  );
  await expect(tile('spotify:album:w0')).toHaveAttribute('aria-pressed', 'false');
  const ring = cellOf('spotify:album:w1').getByTestId('music-ring');
  await expect(ring).toHaveCount(1);
  await expect(ring.locator('path')).toHaveCSS('stroke', await token(popover(), '--accent'));
  await expect(cellOf('spotify:album:w0').getByTestId('music-ring')).toHaveCount(0);
  const cover = page.getByTestId('top-music-cover');
  await expect(cover).toHaveAccessibleName('Album w1, chapters with this album');
  await expect(cover).not.toHaveAttribute('data-landing');
  await expect(cover.locator('img')).toHaveCSS('visibility', 'visible');
  await expect(cover.locator('img')).toHaveCSS('opacity', '1');
  const b = (await cover.boundingBox())!;
  expect(b.width).toBe(24);
  await expect(page.locator('.music-fly')).toHaveCount(0);
  await popover().getByTestId('music-back').click();
  const row = popover().locator('[data-testid="music-playlist"][data-id="p-walk"]');
  await expect(row).toHaveAttribute('aria-current', 'true');
  await expect(row.getByTestId('music-playlist-now')).toBeVisible();
  await expect(
    popover().locator(`[data-testid="music-playlist"][data-id="${POEMS_ID}"]`),
  ).not.toHaveAttribute('aria-current');
  // The grid opens on the playing album with its ring already there.
  await row.click();
  await expect(cellOf('spotify:album:w1').getByTestId('music-ring')).toHaveAttribute(
    'data-mark',
    'there',
  );
  await closeMusic();
});

test('MU-5 a refusal shows one plain line and draws nothing', async () => {
  await invoke('test.music', { spotify: { ...FAKE, play: 'not-premium' } });
  await openGrid('p-walk');
  await watchMotion();
  await tile('spotify:album:w2').click();
  await expect(popover().getByTestId('music-play-note')).toHaveText(NOT_PREMIUM_LINE);
  await expect(popover().getByTestId('music-play-note')).toHaveAttribute('role', 'status');
  await expect(tile('spotify:album:w2')).toHaveAttribute('aria-pressed', 'false');
  await expect(cellOf('spotify:album:w2').getByTestId('music-ring')).toHaveCount(0);
  await expect(tile('spotify:album:w1')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('top-music-cover')).toHaveAccessibleName(
    'Album w1, chapters with this album',
  );
  expect(await animated()).not.toContain('music-fly');
  await closeMusic();
});

test('MU-5 the other tiles hush while the click waits and come back', async () => {
  // Spotify not running: the Mac wakes it and the click waits for its device (about 1.5 s).
  await invoke('test.music', { spotify: { ...FAKE, devices: [], playAfterWake: true } });
  await openGrid('p-walk');
  await tile('spotify:album:w3').click();
  await expect(popover().getByTestId('music-grid')).toHaveClass(/\bhush\b/);
  await expect(cellOf('spotify:album:w0')).toHaveCSS('opacity', '0.45');
  await expect(cellOf('spotify:album:w3')).toHaveCSS('opacity', '1');
  await expect(popover().getByTestId('music-play-note')).toHaveText(OPENING_SPOTIFY);
  await expect(tile('spotify:album:w3')).toHaveAttribute('aria-pressed', 'true', {
    timeout: 15_000,
  });
  await expect(popover().getByTestId('music-grid')).not.toHaveClass(/\bhush\b/);
  await expect(cellOf('spotify:album:w0')).toHaveCSS('opacity', '1');
  await expect(popover().getByTestId('music-play-note')).toHaveText('');
  await expect(cellOf('spotify:album:w1').getByTestId('music-ring')).toHaveCount(0);
  await closeMusic();
});

test('MU-6 the poll shows what is playing as the small cover', async () => {
  await invoke('test.music', { spotify: { ...FAKE, now: ELSEWHERE } });
  expect(await page.evaluate(() => document.visibilityState)).toBe('visible');
  await lookNow();
  const cover = page.getByTestId('top-music-cover');
  await expect(cover).toHaveAccessibleName('Elsewhere, chapters with this album');
  await expect(cover.locator('img')).toHaveCount(1);
  // The playlist it plays from is the one marked (rain is not chosen, so none is).
  await openMusic();
  await expect(popover().locator('[data-testid="music-playlist"][aria-current]')).toHaveCount(0);
  await closeMusic();
});

test('MU-7 the first album heard while a chapter is picked is written once, shows beside the bookmark, and Chapters with this album lists the chapter and opens it', async () => {
  expect((await invoke('music.heardList', {})).heard).toEqual([]);
  await page
    .getByTestId('top-writing')
    .selectOption({ label: "Chapter 1: The Archivist's Door, present (2075)" });
  await expect
    .poll(async () => (await invoke('music.heardList', {})).heard.map((h) => h.chapterId))
    .toEqual(['CH1']);
  // Another album playing later never changes it.
  await invoke('test.music', {
    spotify: {
      ...FAKE,
      now: { ...ELSEWHERE, albumUri: 'spotify:album:w5', album: 'Album w5', artist: 'Someone' },
    },
  });
  await lookNow();
  await expect(page.getByTestId('top-music-cover')).toHaveAccessibleName(
    'Elsewhere, chapters with this album',
  );
  const heard = (await invoke('music.heardList', {})).heard;
  expect(heard).toHaveLength(1);
  expect(heard[0]).toMatchObject({ chapterId: 'CH1', albumUri: 'spotify:album:x9' });

  await page.getByTestId('top-relevant').click();
  const desk = page.getByTestId('desk-album');
  await expect(desk).toBeVisible();
  await expect(desk).toHaveAccessibleName('Elsewhere, Them');
  const d = (await desk.boundingBox())!;
  expect(d.width).toBe(32);
  await expect(page.getByTestId('bookmark')).toContainText('You were writing');
  await desk.click();
  const chapters = popover().getByTestId('music-album-chapters');
  await expect(chapters).toBeVisible();
  await expect(chapters.getByTestId('music-album-back')).toBeFocused();
  await expect(chapters.getByTestId('music-album-name')).toHaveCSS(
    'color',
    await token(chapters, '--ink-2'),
  );
  await expect(chapters.getByTestId('music-album-chapter')).toHaveText([
    "Chapter 1, The Archivist's Door",
  ]);
  // Music at the head goes back to the panel.
  await chapters.getByTestId('music-album-back').click();
  await expect(popover().getByTestId('music-list')).toBeVisible();
  expect(
    await page.evaluate(
      () => document.activeElement?.closest('[data-testid="music-popover"]') !== null,
    ),
  ).toBe(true);
  await closeMusic();
  // The small cover opens the same list; a row opens the chapter and closes Music.
  await page.getByTestId('top-music-cover').click();
  await popover().getByTestId('music-album-chapter').click();
  await expect(popover()).toHaveCount(0);
  await expect(page.getByTestId('editor')).toBeVisible();
  await expect(page.getByTestId('editor')).toContainText("The Archivist's Door");
  // A chapter that heard nothing yet, picked: what plays shows; another album has no chapter.
  await page
    .getByTestId('top-writing')
    .selectOption({ label: 'Chapter 2: Two Kitchens, backstory (2032)' });
  await expect
    .poll(async () => (await invoke('music.heardList', {})).heard.map((h) => h.chapterId))
    .toEqual(['CH2', 'CH1']);
  await page.getByTestId('top-writing').selectOption('');
  await invoke('test.music', {
    spotify: {
      ...FAKE,
      now: { ...ELSEWHERE, albumUri: 'spotify:album:r1', album: 'Album r1', artist: 'Someone' },
    },
  });
  await lookNow();
  await page.getByTestId('top-music-cover').click();
  await expect(popover().getByTestId('music-album-chapters')).toContainText(NO_CHAPTER_HEARD);
  await closeMusic();
});

test('MU-5 an answer that lands after the grid has gone flies nothing later', async () => {
  // The chapter has its own album, so the small cover shows that one, not what plays.
  await page
    .getByTestId('top-writing')
    .selectOption({ label: "Chapter 1: The Archivist's Door, present (2075)" });
  await expect(page.getByTestId('top-music-cover')).toHaveAccessibleName(
    'Elsewhere, chapters with this album',
  );
  // Spotify wakes slowly; Music closes before it answers.
  await invoke('test.music', { spotify: { ...FAKE, devices: [], playAfterWake: true } });
  await openGrid('p-walk');
  await tile('spotify:album:w6').click();
  await closeMusic();
  await expect
    .poll(async () => (await invoke('music.now', {})).playing?.albumUri ?? null, {
      timeout: 15_000,
    })
    .toBe('spotify:album:w6');
  await page.waitForTimeout(300);
  await watchMotion();
  await openGrid('p-walk');
  await expect(tile('spotify:album:w6')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(500);
  expect(await animated()).not.toContain('music-fly');
  await expect(page.getByTestId('top-music-cover')).not.toHaveAttribute('data-landing');
  await closeMusic();
  await page.getByTestId('top-writing').selectOption('');
});

test('MU-5 reduced motion still lands every state', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  try {
    await invoke('test.music', { spotify: FAKE });
    await page.evaluate(() => {
      const w = window as unknown as { __moved: string[] };
      w.__moved = [];
      new MutationObserver((list) => {
        for (const m of list) {
          for (const n of m.addedNodes) {
            if (n instanceof HTMLElement && n.classList.contains('music-fly'))
              w.__moved.push('fly');
          }
          if (m.target instanceof HTMLElement && m.target.classList.contains('hush')) {
            w.__moved.push('hush');
          }
        }
      }).observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['class'],
      });
    });
    await watchMotion();
    await openGrid('p-walk');
    await tile('spotify:album:w4').click();
    await expect(tile('spotify:album:w4')).toHaveAttribute('aria-pressed', 'true');
    const ring = cellOf('spotify:album:w4').getByTestId('music-ring');
    await expect(ring).toHaveCount(1);
    await expect(ring.locator('path')).toHaveCSS('animation-name', 'none');
    await expect(cellOf('spotify:album:w0')).toHaveCSS('transition-duration', '0s');
    const cover = page.getByTestId('top-music-cover');
    await expect(cover).toHaveAccessibleName('Album w4, chapters with this album');
    await expect(cover).not.toHaveAttribute('data-landing');
    await popover().getByTestId('music-back').click();
    await expect(
      popover().locator('[data-testid="music-playlist"][data-id="p-walk"]'),
    ).toHaveAttribute('aria-current', 'true');
    expect(await animated()).toEqual([]);
    expect(await page.evaluate(() => (window as unknown as { __moved: string[] }).__moved)).toEqual(
      [],
    );
    await closeMusic();
  } finally {
    await page.emulateMedia({ reducedMotion: null });
  }
});

test('MU-11 the popover and the group read in all six themes', async () => {
  const root = page.locator('html');
  const seen: Record<string, { surface: string; ink: string }> = {};
  for (const imprint of ['saga', 'fantasy', 'poetry']) {
    for (const theme of ['light', 'dark']) {
      await page.evaluate(
        ([i, t]) => {
          document.documentElement.setAttribute('data-imprint', i!);
          document.documentElement.setAttribute('data-theme', t!);
        },
        [imprint, theme],
      );
      const ink = await token(root, '--ink');
      const ink2 = await token(root, '--ink-2');
      const ink3 = await token(root, '--ink-3');
      await openMusic();
      const list = popover().getByTestId('music-list');
      await expect(list).toBeVisible();
      const surface = await bg(root, '--surface');
      seen[`${imprint}-${theme}`] = { surface, ink };
      await expect(popover()).toHaveCSS('background-color', surface);
      await expect(popover()).toHaveCSS('border-top-color', await token(root, '--line'));
      expect(await popover().evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe('none');
      const name = list.getByTestId('music-playlist').first().locator('.title');
      await expect(name).toHaveCSS('color', ink);
      for (const img of await list.locator('.music-strip img').all()) {
        await expect(img).toHaveCSS('opacity', '1');
      }
      await list.locator('[data-testid="music-playlist"][data-id="p-walk"]').click();
      const back = popover().getByTestId('music-back');
      await expect(back).toHaveCSS('color', ink2);
      expect(await back.evaluate((el) => getComputedStyle(el).color)).not.toBe(ink3);
      await expect(popover().locator('.music-grid-name')).toHaveCSS('color', ink);
      for (const img of await popover().locator('.music-tile img').all()) {
        await expect(img).toHaveCSS('opacity', '1');
      }
      await expect(page.getByTestId('top-music-cover').locator('img')).toHaveCSS('opacity', '1');
      await closeMusic();
      await rail(page, 'Settings').click();
      const group = settings();
      await expect(group.getByRole('heading', { level: 4 }).first()).toHaveCSS('color', ink);
      await expect(group.getByTestId('music-account')).toHaveCSS('color', ink2);
      await expect(group.locator('.music-check span').first()).toHaveCSS('color', ink);
      for (const label of await group.locator('h3, h4, label, .music-account').all()) {
        expect(await label.evaluate((el) => getComputedStyle(el).color)).not.toBe(ink3);
      }
      await rail(page, 'Characters').click();
    }
  }
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-imprint', 'saga');
    document.documentElement.removeAttribute('data-theme');
  });
  // The six themes really were six: light differs from dark, and the imprints from each other.
  for (const imprint of ['saga', 'fantasy', 'poetry']) {
    expect(seen[`${imprint}-light`]!.surface).not.toBe(seen[`${imprint}-dark`]!.surface);
    expect(seen[`${imprint}-light`]!.ink).not.toBe(seen[`${imprint}-dark`]!.ink);
  }
  for (const theme of ['light', 'dark']) {
    const surfaces = ['saga', 'fantasy', 'poetry'].map((i) => seen[`${i}-${theme}`]!.surface);
    expect(new Set(surfaces).size).toBe(3);
  }
});

test('MU-4 with no chosen playlist the list says so in one sentence', async () => {
  await rail(page, 'Settings').click();
  for (const id of [POEMS_ID, 'p-walk']) {
    await settings().locator(`[data-id="${id}"]`).uncheck();
  }
  await openMusic();
  await expect(popover().getByTestId('music-list')).toHaveCount(0);
  await expect(popover()).toContainText(NO_PLAYLISTS_CHOSEN);
  await closeMusic();
});

/** A colour token as a background resolves it. */
async function bg(el: Locator, name: string): Promise<string> {
  return el.evaluate((node, v) => {
    const p = document.createElement('span');
    p.style.backgroundColor = `var(${v})`;
    node.appendChild(p);
    const c = getComputedStyle(p).backgroundColor;
    p.remove();
    return c;
  }, name);
}
