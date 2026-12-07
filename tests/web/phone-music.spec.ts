import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import type { Store } from '../../src/main/db';
import {
  OPENING_SPOTIFY_PHONE,
  REFUSED_LINE,
  connectedAs,
  noReturnLine,
} from '../../src/shared/domain/music/lines';
import { MUSIC_TEST_ENV } from '../../src/shared/ipcMusic';
import { PENDING_KEY } from '../../src/web/music';
import {
  connectTo,
  openFixture,
  seedFixtureNovel,
  setVisible,
  startWebServer,
  webDb,
} from './server';
import type { WebDb, WebServer } from './server';
import { smallTargets } from './layout';

/**
 * A61 (MU-1, MU-5, MU-6, MU-8): Music on the phone, through the local
 * function with the fake Spotify from its environment, on Chromium at iPhone
 * size (the `touch` project; WebKit cannot start on this Mac). The phone
 * reads no playlist, so the shelves the Mac read are seeded in the database.
 */
let db: WebDb;
let server: WebServer;
let store: Store;

test.describe.configure({ mode: 'serial' });
test.skip(({ browserName }) => browserName !== 'chromium', 'Music on the phone runs on Chromium.');

const ACCOUNT = { id: 'tommy', name: 'Tommy' };
const PLAYLISTS = [
  { id: 'p-master', name: 'master (ii)', chosen: true, size: 9 },
  { id: 'p-candidate', name: 'candidate', chosen: true, size: 6 },
  { id: 'p-staging', name: 'staging', chosen: false, size: 3 },
];
const albumUri = (list: string, i: number) => `spotify:album:${list}-${i}`;

/** The fake for the function: the account, and whether a phone of Tommy's is listed. */
const fake = (phone: boolean) =>
  JSON.stringify({
    account: ACCOUNT,
    devices: phone ? [{ id: 'iphone', name: "Tommy's iPhone", type: 'Smartphone' }] : [],
  });

async function seedShelves(s: Store): Promise<void> {
  const lists = s.db.collection<Record<string, unknown>>('music_playlists');
  const shelves = s.db.collection<Record<string, unknown>>('music_shelves');
  const albums = s.db.collection<Record<string, unknown>>('music_albums');
  for (const [order, p] of PLAYLISTS.entries()) {
    await lists.insertOne({
      _id: p.id as never,
      name: p.name,
      uri: `spotify:playlist:${p.id}`,
      order,
      chosen: p.chosen,
      snapshotId: 's1',
      readAt: new Date().toISOString(),
      coverUrl: null,
    });
    for (let i = 0; i < p.size; i++) {
      const uri = albumUri(p.id, i);
      await shelves.insertOne({
        _id: `${p.id}|${uri}` as never,
        playlistId: p.id,
        albumUri: uri,
        order: i,
        firstTrackUri: `spotify:track:${p.id}-${i}`,
        firstTrackAt: i * 10,
      });
      await albums.insertOne({
        _id: uri as never,
        album: `Album ${i} of ${p.name}`,
        artist: 'Someone',
        coverUrl: `https://i.scdn.co/image/${p.id}-${i}`,
      });
    }
  }
}

/** The account the Mac (or an earlier sign-in) stored, or none. */
async function setConnected(on: boolean): Promise<void> {
  const account = store.db.collection<Record<string, unknown>>('music_account');
  await account.deleteMany({});
  if (!on) return;
  await account.insertOne({
    _id: 'account' as never,
    ...ACCOUNT,
    tokens: { accessToken: 'access', refreshToken: 'refresh', expiresAt: Date.now() + 86_400_000 },
    connectedAt: Date.now(),
  });
}

test.beforeAll(async () => {
  db = webDb();
  await seedFixtureNovel(db);
  store = await connectTo(db);
  await seedShelves(store);
  server = await startWebServer(db, { [MUSIC_TEST_ENV]: fake(true) });
});

test.afterAll(async () => {
  await server?.stop();
  await store?.close();
});

/** Every channel the page sends to /rpc, from now on. */
function rpcChannels(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (r) => {
    if (!r.url().endsWith('/rpc')) return;
    try {
      seen.push(JSON.parse(r.postData() ?? '{}').channel as string);
    } catch {
      // A keepalive batch or an empty body.
    }
  });
  return seen;
}

async function openMusic(page: Page): Promise<Locator> {
  await page.getByTestId('bible-menu-button').tap();
  await page.getByTestId('more-music').tap();
  const sheet = page.getByTestId('music-sheet');
  await expect(sheet).toBeVisible();
  await expect(page.getByTestId('bible-sheet')).toBeHidden();
  return sheet;
}

const row = (sheet: Locator, id: string) =>
  sheet.locator(`[data-testid="music-playlist"][data-id="${id}"]`);

/** A box's size on screen. */
const size = async (l: Locator) => {
  const b = await l.boundingBox();
  if (!b) throw new Error('not on screen');
  return b;
};

test('MU-8 More has Music and it opens a sheet on the chosen playlists at three columns, each row a strip of six covers, no counts', async ({
  page,
}) => {
  await setConnected(true);
  await openFixture(page, server.url);
  // Music sits after Writing tools and before Relevant to Session.
  await page.getByTestId('bible-menu-button').tap();
  const labels = await page.getByTestId('phone-more').getByRole('button').allInnerTexts();
  const at = labels.indexOf('Music');
  expect(labels[at - 1]).toBe('Writing tools');
  expect(labels[at + 1]).toBe('Relevant to Session');
  await page.goBack();
  const sheet = await openMusic(page);
  await expect(sheet.getByRole('heading', { name: 'Music' })).toBeVisible();
  await expect(sheet.getByTestId('music-playlist')).toHaveCount(2);
  await expect(row(sheet, 'p-staging')).toHaveCount(0);
  for (const id of ['p-master', 'p-candidate']) {
    const strip = row(sheet, id).getByTestId('music-strip');
    await expect(strip.locator('img')).toHaveCount(6);
    const cell = await size(strip.locator('img').first());
    expect(cell.width).toBeGreaterThanOrEqual(24);
  }
  // No counts anywhere, no checkbox, no Read again.
  expect(await sheet.innerText()).not.toMatch(/\d/);
  await expect(sheet.locator('input[type="checkbox"]')).toHaveCount(0);
  await expect(sheet.getByTestId('music-read-again')).toHaveCount(0);
  // The sheet's body is what scrolls, and the grid is three columns.
  await expect(sheet.locator('.ph-sheet-body')).toHaveAttribute('data-music-scroller', '');
  await row(sheet, 'p-master').tap();
  const grid = sheet.getByTestId('music-grid');
  await expect(grid).toHaveAttribute('data-columns', '3');
  const columns = await grid.evaluate(
    (el) => getComputedStyle(el).gridTemplateColumns.split(' ').length,
  );
  expect(columns).toBe(3);
  await expect(grid.getByTestId('music-tile')).toHaveCount(9);
});

test('MU-8 a row opens the grid, the tiles are 44px targets, Playlists goes back, back closes the sheet (a history entry)', async ({
  page,
}) => {
  await setConnected(true);
  await openFixture(page, server.url);
  const sheet = await openMusic(page);
  await row(sheet, 'p-candidate').tap();
  const back = sheet.getByTestId('music-back');
  await expect(back).toBeVisible();
  await expect(sheet.getByTestId('music-tile')).toHaveCount(6);
  expect(await smallTargets(sheet)).toEqual([]);
  const tile = await size(sheet.getByTestId('music-tile').first());
  expect(Math.min(tile.width, tile.height)).toBeGreaterThanOrEqual(44);
  const word = await size(back);
  expect(Math.min(word.width, word.height)).toBeGreaterThanOrEqual(43.5);
  await back.tap();
  await expect(sheet.getByTestId('music-list')).toBeVisible();
  await expect(row(sheet, 'p-candidate')).toBeFocused();
  await page.goBack();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('bible-sheet')).toBeHidden();
  await expect(page.getByTestId('workspace')).toBeVisible();
  // The row that opened it is gone: the focus goes to the bible menu.
  await expect(page.getByTestId('bible-menu-button')).toBeFocused();
});

test('MU-8 PH-25 a cover shown once is answered from the read store without a request', async ({
  page,
}) => {
  await setConnected(true);
  await openFixture(page, server.url);
  const sheet = await openMusic(page);
  await expect(row(sheet, 'p-master').getByTestId('music-strip').locator('img')).toHaveCount(6);
  await expect(row(sheet, 'p-candidate').getByTestId('music-strip').locator('img')).toHaveCount(6);
  // The answers are kept in IndexedDB once they land.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            const open = indexedDB.open('nc-phone-reads');
            open.onerror = () => resolve(-1);
            open.onsuccess = () => {
              const idb = open.result;
              const names = [...idb.objectStoreNames].filter((n) => n === 'meta');
              let count = 0;
              let left = names.length;
              if (!left) return resolve(0);
              const tx = idb.transaction(names, 'readonly');
              for (const n of names) {
                const all = tx.objectStore(n).getAllKeys();
                all.onsuccess = () => {
                  count += all.result.filter((k) => String(k).includes('music.cover')).length;
                  if (--left === 0) resolve(count);
                };
              }
            };
          }),
      ),
    )
    .toBeGreaterThanOrEqual(12);
  // A fresh page: the strips open with no request for a cover.
  await page.reload();
  await expect(page.getByTestId('workspace')).toBeVisible();
  const channels = rpcChannels(page);
  const again = await openMusic(page);
  await expect(row(again, 'p-master').getByTestId('music-strip').locator('img')).toHaveCount(6);
  await expect(row(again, 'p-candidate').getByTestId('music-strip').locator('img')).toHaveCount(6);
  expect(channels).toContain('music.playlists');
  expect(channels.filter((c) => c === 'music.cover')).toEqual([]);
});

test('MU-5 a tile plays on the phone and the list marks the playlist', async ({ page }) => {
  await setConnected(true);
  await openFixture(page, server.url);
  const sheet = await openMusic(page);
  await row(sheet, 'p-master').tap();
  const tile = sheet.locator(`[data-testid="music-tile"][data-album="${albumUri('p-master', 2)}"]`);
  await tile.tap();
  await expect(tile).toHaveAttribute('aria-pressed', 'true');
  await expect(sheet.getByTestId('music-play-note')).toHaveText('');
  await sheet.getByTestId('music-back').tap();
  await expect(row(sheet, 'p-master')).toHaveAttribute('aria-current', 'true');
  await expect(row(sheet, 'p-candidate')).not.toHaveAttribute('aria-current', 'true');
});

test('MU-5 no device: the line says Opening Spotify, the page navigates to the spotify link, and on coming back the click plays once', async ({
  page,
}) => {
  await setConnected(true);
  // The same database, a function whose Spotify lists no device of the phone's.
  const asleep = await startWebServer(db, { [MUSIC_TEST_ENV]: fake(false) });
  try {
    // The spotify: link is a navigation the browser hands elsewhere; it is caught as it is asked.
    const opened: string[] = [];
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Page.enable');
    cdp.on('Page.frameRequestedNavigation', (e) => {
      if (e.url.startsWith('spotify:')) opened.push(e.url);
    });
    const plays: string[] = [];
    let woken = false;
    // Spotify wakes once the page has left for it: the next play finds the phone.
    await page.route('**/rpc', async (route) => {
      const body = JSON.parse(route.request().postData() ?? '{}') as { channel?: string };
      if (body.channel !== 'music.play') return route.continue();
      plays.push(body.channel);
      const res = await route.fetch();
      if (!woken) return route.fulfill({ response: res });
      const json = (await res.json()) as { result: { result: string; note: string | null } };
      return route.fulfill({
        response: res,
        json: { ...json, result: { result: 'playing', note: null } },
      });
    });
    await openFixture(page, asleep.url);
    const sheet = await openMusic(page);
    await row(sheet, 'p-candidate').tap();
    const uri = albumUri('p-candidate', 1);
    const tile = sheet.locator(`[data-testid="music-tile"][data-album="${uri}"]`);
    await tile.tap();
    await expect(sheet.getByTestId('music-play-note')).toHaveText(OPENING_SPOTIFY_PHONE);
    await expect.poll(() => opened).toEqual(['spotify:playlist:p-candidate']);
    expect(plays).toHaveLength(1);
    await expect(tile).toHaveAttribute('aria-pressed', 'false');
    // Away to Spotify and back.
    woken = true;
    await setVisible(page, false);
    await setVisible(page, true);
    await expect(tile).toHaveAttribute('aria-pressed', 'true');
    await expect(sheet.getByTestId('music-play-note')).toHaveText('');
    expect(plays).toHaveLength(2);
    // Once: coming back again plays nothing more.
    await setVisible(page, false);
    await setVisible(page, true);
    await page.waitForTimeout(300);
    expect(plays).toHaveLength(2);
  } finally {
    await asleep.stop();
  }
});

/** A sign-in that left from `hash`: the pending one the page kept before leaving for Spotify. */
async function leftForSpotify(page: Page, state: string, hash = '#/people'): Promise<void> {
  await page.evaluate(
    ({ key, pending }) => {
      for (const s of [sessionStorage, localStorage]) s.setItem(key, JSON.stringify(pending));
    },
    {
      key: PENDING_KEY,
      pending: {
        verifier: 'v'.repeat(86),
        state: 'st-kept',
        redirect: `${server.url}/`,
        back: hash,
        at: Date.now(),
      },
    },
  );
  await page.goto(`${server.url}/?code=x&state=${state}`);
}

test('MU-1 the return with a code connects through music.finish, the address is cleaned and the sheet reads the account', async ({
  page,
}) => {
  await setConnected(false);
  await openFixture(page, server.url);
  const channels = rpcChannels(page);
  await leftForSpotify(page, 'st-kept');
  const sheet = page.getByTestId('music-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId('music-playlist')).toHaveCount(2);
  expect(new URL(page.url()).search).toBe('');
  expect(new URL(page.url()).hash).toBe('#/people');
  expect(channels).toContain('music.finish');
  expect(await page.evaluate((k) => sessionStorage.getItem(k), PENDING_KEY)).toBeNull();
  expect(await page.evaluate((k) => localStorage.getItem(k), PENDING_KEY)).toBeNull();
  const kept = await store.db.collection('music_account').findOne({});
  expect(kept?.name).toBe('Tommy');
  // Settings on the phone reads the account too.
  await page.goBack();
  await page.getByTestId('bible-menu-button').tap();
  await page.getByTestId('phone-more').getByRole('button', { name: 'Settings' }).tap();
  await expect(page.getByTestId('music-account')).toHaveText(connectedAs('Tommy'));
});

test('MU-1 a return with the wrong state shows the refused line and keeps nothing', async ({
  page,
}) => {
  await setConnected(false);
  await openFixture(page, server.url);
  await leftForSpotify(page, 'st-forged');
  const sheet = page.getByTestId('music-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId('music-note')).toHaveText(REFUSED_LINE);
  await expect(sheet.getByTestId('music-connect')).toBeVisible();
  expect(new URL(page.url()).search).toBe('');
  expect(await store.db.collection('music_account').countDocuments()).toBe(0);
  expect(await page.evaluate((k) => localStorage.getItem(k), PENDING_KEY)).toBeNull();
});

test('MU-1 Connect on the phone leaves for Spotify, and the return finishes in a fresh web view from the kept copy', async ({
  page,
}) => {
  await setConnected(false);
  await page.route('https://accounts.spotify.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Spotify</p>' }),
  );
  await openFixture(page, server.url);
  const sheet = await openMusic(page);
  await sheet.getByTestId('music-connect').tap();
  await page.waitForURL(/accounts\.spotify\.com\/authorize/);
  const auth = new URL(page.url());
  expect(auth.searchParams.get('redirect_uri')).toBe(`${server.url}/`);
  expect(auth.searchParams.get('code_challenge_method')).toBe('S256');
  expect(auth.searchParams.get('scope')?.split(' ')).toHaveLength(4);
  // iOS may hand the return to a fresh web view: no sessionStorage, the localStorage copy kept.
  const fresh = await page.context().newPage();
  await fresh.goto(`${server.url}/?code=x&state=${auth.searchParams.get('state')}`);
  const back = fresh.getByTestId('music-sheet');
  await expect(back.getByTestId('music-playlist')).toHaveCount(2);
  expect(new URL(fresh.url()).search).toBe('');
  expect((await store.db.collection('music_account').findOne({}))?.name).toBe('Tommy');
  await fresh.close();
});

test('MU-1 a sign-in that came back with no code names the redirect of the phone', async ({
  page,
}) => {
  await setConnected(false);
  await openFixture(page, server.url);
  await page.evaluate(
    ({ key, pending }) => {
      for (const s of [sessionStorage, localStorage]) s.setItem(key, JSON.stringify(pending));
    },
    {
      key: PENDING_KEY,
      pending: {
        verifier: 'v'.repeat(86),
        state: 'st-kept',
        redirect: `${server.url}/`,
        back: '#/people',
        at: Date.now() - 5000,
      },
    },
  );
  await setVisible(page, false);
  await setVisible(page, true);
  const sheet = page.getByTestId('music-sheet');
  await expect(sheet.getByTestId('music-note')).toHaveText(noReturnLine(`${server.url}/`));
  await expect(sheet.getByTestId('music-connect')).toBeVisible();
  expect(await page.evaluate((k) => localStorage.getItem(k), PENDING_KEY)).toBeNull();
});

/** A sign-in kept in both storages, as Connect left it. */
async function keepPending(page: Page, over: { back?: string; at?: number } = {}): Promise<void> {
  await page.evaluate(
    ({ key, pending }) => {
      for (const s of [sessionStorage, localStorage]) s.setItem(key, JSON.stringify(pending));
    },
    {
      key: PENDING_KEY,
      pending: {
        verifier: 'v'.repeat(86),
        state: 'st-kept',
        redirect: `${server.url}/`,
        back: over.back ?? '#/people',
        at: over.at ?? Date.now(),
      },
    },
  );
}

test('MU-1 PH-30 an empty return noticed as the page loads opens the sheet, and back leaves the place in one step', async ({
  page,
}) => {
  await setConnected(false);
  await openFixture(page, server.url);
  await keepPending(page, { at: Date.now() - 5000 });
  await page.goto('about:blank');
  await page.goto(`${server.url}/#/outline`);
  const sheet = page.getByTestId('music-sheet');
  await expect(sheet.getByTestId('music-note')).toHaveText(noReturnLine(`${server.url}/`));
  await page.getByTestId('sheet-scrim').tap({ position: { x: 20, y: 20 } });
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('phone-outline')).toBeVisible();
  await page.goBack();
  await expect.poll(() => page.url()).toBe('about:blank');
});

test('MU-1 a return to Settings shows the line there and opens no sheet', async ({ page }) => {
  await setConnected(false);
  await openFixture(page, server.url);
  await page.getByTestId('bible-menu-button').tap();
  await page.getByTestId('phone-more').getByRole('button', { name: 'Settings' }).tap();
  await expect(page.getByTestId('music-connect')).toBeVisible();
  const settings = new URL(page.url()).hash;
  await keepPending(page, { back: settings });
  await page.goto(`${server.url}/?code=x&state=st-kept`);
  await expect(page.getByTestId('music-account')).toHaveText(connectedAs('Tommy'));
  expect(new URL(page.url()).hash).toBe(settings);
  await page.waitForTimeout(300);
  await expect(page.getByTestId('music-sheet')).toHaveCount(0);
});

test('MU-8 Disconnect on the phone disconnects both sides', async ({ page }) => {
  await setConnected(true);
  await openFixture(page, server.url);
  await page.getByTestId('bible-menu-button').tap();
  await page.getByTestId('phone-more').getByRole('button', { name: 'Settings' }).tap();
  await page.getByTestId('music-disconnect').tap();
  await expect(page.getByTestId('music-connect')).toBeVisible();
  await expect.poll(() => store.db.collection('music_account').countDocuments()).toBe(0);
});

test('MU-8 Settings on the phone shows the Spotify row and no Playlists list', async ({ page }) => {
  await setConnected(true);
  await openFixture(page, server.url);
  const channels = rpcChannels(page);
  await page.getByTestId('bible-menu-button').tap();
  await page.getByTestId('phone-more').getByRole('button', { name: 'Settings' }).tap();
  const group = page.getByTestId('music-settings');
  await expect(group).toBeVisible();
  await expect(group.getByTestId('music-account')).toHaveText(connectedAs('Tommy'));
  await expect(group.getByTestId('music-disconnect')).toBeVisible();
  await expect(group.getByTestId('music-playlist-check')).toHaveCount(0);
  await expect(group.getByTestId('music-read-again')).toHaveCount(0);
  await expect(group.getByTestId('music-reading')).toHaveCount(0);
  await expect(group.getByRole('heading', { name: 'Playlists' })).toHaveCount(0);
  expect(await smallTargets(group)).toEqual([]);
  // The phone sends no desk channel for Music.
  expect(channels).not.toContain('music.read');
  expect(channels).not.toContain('music.choose');
  expect(channels).not.toContain('music.connect');
});

test('MU-11 the sheet reads in both themes', async ({ page }) => {
  await setConnected(true);
  await openFixture(page, server.url);
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    const sheet = await openMusic(page);
    await expect(row(sheet, 'p-master').getByTestId('music-strip').locator('img')).toHaveCount(6);
    const read = await sheet.evaluate((el) => {
      const css = getComputedStyle(document.documentElement);
      const probe = document.createElement('span');
      el.appendChild(probe);
      const color = (v: string) => {
        probe.style.color = css.getPropertyValue(v);
        return getComputedStyle(probe).color;
      };
      const out = {
        ink: color('--ink'),
        ink2: color('--ink-2'),
        name: getComputedStyle(el.querySelector('.music-playlist-name > .title')!).color,
        text: (el as HTMLElement).innerText,
        covers: [...el.querySelectorAll('.music-strip img')].map(
          (i) => getComputedStyle(i).opacity,
        ),
      };
      probe.remove();
      return out;
    });
    expect(read.name, theme).toBe(read.ink);
    expect(read.text).not.toContain(String.fromCharCode(0x2014));
    expect(new Set(read.covers)).toEqual(new Set(['1']));
    await row(sheet, 'p-master').tap();
    const back = await sheet.getByTestId('music-back').evaluate((el) => getComputedStyle(el).color);
    expect(back, theme).toBe(read.ink2);
    await page.goBack();
    await expect(sheet).toBeHidden();
  }
});

test('PH-30 the Changes sheet, opened from a More row that is gone, gives the focus to the bible menu on close', async ({
  page,
}) => {
  await openFixture(page, server.url);
  await page.getByTestId('bible-menu-button').tap();
  await page.getByTestId('phone-more').getByRole('button', { name: 'Changes' }).tap();
  const changes = page.getByTestId('changes-sheet');
  await expect(changes).toBeVisible();
  await expect(page.getByTestId('bible-sheet')).toBeHidden();
  await page.goBack();
  await expect(changes).toBeHidden();
  // The More row that opened it left with the bible sheet: never a detached row, never the body.
  await expect(page.getByTestId('bible-menu-button')).toBeFocused();
});

test('MU-8 MU-11 unconnected, the sheet holds the Spotify row as one row, as Settings on the phone draws it', async ({
  page,
}) => {
  await setConnected(false);
  await openFixture(page, server.url);
  const sheet = await openMusic(page);
  const row = sheet.locator('.music-row');
  await expect(row.getByTestId('music-connect')).toBeVisible();
  const look = await row.evaluate((el) => {
    const head = el.querySelector('h4')!.getBoundingClientRect();
    const button = el.querySelector('button')!.getBoundingClientRect();
    return {
      direction: getComputedStyle(el).flexDirection,
      // Side by side: the button starts after the heading, on its line.
      after: button.left >= head.right,
      sameLine: Math.abs(button.top + button.height / 2 - (head.top + head.height / 2)) < 4,
      headLeft: head.left - el.getBoundingClientRect().left,
    };
  });
  expect(look).toEqual({ direction: 'row', after: true, sameLine: true, headLeft: 0 });
});
