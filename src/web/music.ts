import { useEffect } from 'react';
import { buildAuthUrl, makeState, makeVerifier } from '../shared/domain/music/pkce';
import { OPENING_SPOTIFY_PHONE, OPEN_SPOTIFY_PHONE } from '../shared/domain/music/lines';
import type { MusicOutcome } from '../shared/domain/music/lines';
import { playlistUri } from '../shared/domain/music/spotify';
import type { PlaylistWire, ShelfAlbumWire } from '../shared/ipcMusic';
import type {
  KeptStorage,
  MusicPage,
  MusicStateModule,
  MusicWebModule,
  Pending,
  Return,
} from './musicTypes';
import type * as thisModule from './music';
import type * as stateModule from '../renderer/src/workspace/music/state';
import { call } from '../renderer/src/api';
import { reveal } from '../renderer/src/workspace/phone/musicReveal';
import {
  clearAsked,
  load,
  play,
  setConnectStarter,
  music,
  setNoDeviceStarter,
  setOutcome,
  setPlayNote,
  setRedirect,
} from '../renderer/src/workspace/music/state';

/**
 * A61 (MU-1, MU-5, MU-8): the phone's own side of Spotify, FlowState's
 * `src/music/connect.ts` and the wake in `src/ui/music/state.ts` for the
 * page. Connect keeps the verifier and a random state in both storages (iOS
 * may hand the return to a fresh web view of the installed app) and leaves
 * for Spotify's page; the return is read on load, the address cleaned at
 * once, and the code traded by the function (`music.finish`) once the key
 * gate has passed. A cover tapped while Spotify is not running opens it, and
 * the tap plays on coming back within three minutes. Every leaving is a
 * navigation; the page fetches nothing (ARCH-1).
 */

/** Where the sign-in waits while the page is at Spotify's. */
export const PENDING_KEY = 'nc.spotify.pending';
/** A sign-in younger than this has not left yet, so it has not come back empty. */
export const RETURN_GRACE_MS = 1500;
/** How long a tap made while Spotify slept still plays on coming back. */
export const WAKE_MS = 3 * 60_000;

export type { Pending, Return };

/** What this module reaches of the page, swapped by the unit tests. */
export const page: MusicPage = {
  session: (): KeptStorage | null => globalThis.sessionStorage ?? null,
  local: (): KeptStorage | null => globalThis.localStorage ?? null,
  href: (): string => globalThis.location.href,
  origin: (): string => globalThis.location.origin,
  hash: (): string => globalThis.location.hash,
  replace: (url: string): void => globalThis.history.replaceState(null, '', url),
  /** Leaves the page: Spotify's sign-in, or `spotify:` to wake the app. */
  go: (href: string): void => globalThis.location.assign(href),
  visible: (): boolean => globalThis.document.visibilityState === 'visible',
  now: (): number => Date.now(),
  later: (fn: () => void, ms: number): void => void globalThis.setTimeout(fn, ms),
  random: (bytes) => globalThis.crypto.getRandomValues(bytes),
  subtle: () => globalThis.crypto.subtle,
  /** The phone key is kept, so the function may be called. */
  ready: (): boolean => true,
};

const stores = (): KeptStorage[] => {
  const out: KeptStorage[] = [];
  for (const get of [page.session, page.local]) {
    try {
      const s = get();
      if (s) out.push(s);
    } catch {
      // None in this browser.
    }
  }
  return out;
};

export function readPending(): Pending | null {
  for (const s of stores()) {
    try {
      const raw = s.getItem(PENDING_KEY);
      if (raw) return JSON.parse(raw) as Pending;
    } catch {
      // A broken one is no one.
    }
  }
  return null;
}

export function clearPending(): void {
  for (const s of stores()) {
    try {
      s.removeItem(PENDING_KEY);
    } catch {
      // Nothing kept.
    }
  }
}

/** The phone's redirect: the site's own origin, as Spotify's dashboard lists it. */
export const phoneRedirect = (): string => `${page.origin()}/`;

/** Starts the sign-in: remembers the verifier, then leaves for Spotify's own page. */
export async function startConnect(): Promise<void> {
  const pending: Pending = {
    verifier: makeVerifier(page.random),
    state: makeState(page.random),
    redirect: phoneRedirect(),
    back: page.hash() || '#/',
    at: page.now(),
  };
  // Built first: a sign-in that cannot start keeps nothing that later reads as no return.
  const url = await buildAuthUrl({ ...pending, subtle: page.subtle() });
  for (const s of stores()) {
    try {
      s.setItem(PENDING_KEY, JSON.stringify(pending));
    } catch {
      // A storage that refuses keeps nothing; the other may.
    }
  }
  page.go(url);
}

/** A return taken off the address and not finished yet: no empty return is noticed meanwhile. */
let held = false;

/** Reads Spotify's answer off the address and cleans it at once, back to where Connect was tapped. */
export function takeReturn(): Return | null {
  const url = new URL(page.href());
  const code = url.searchParams.get('code') ?? undefined;
  const error = url.searchParams.get('error') ?? undefined;
  if (!code && !error) return null;
  const state = url.searchParams.get('state') ?? undefined;
  // Not Spotify's: an address with a code of its own and no sign-in under way is left alone.
  if (!state && !readPending()) return null;
  page.replace(`${url.pathname}${readPending()?.back ?? (url.hash || '#/')}`);
  held = true;
  return { code, state, error };
}

/**
 * Trades the code through the function and says how it came out, under the
 * Spotify row. No pending sign-in is a refusal (nothing to check the state
 * against); the function refuses a wrong state before an empty code counts
 * as declined.
 */
export async function finishReturn(ret: Return): Promise<MusicOutcome> {
  const pending = readPending();
  clearPending();
  held = false;
  let outcome: MusicOutcome = 'refused';
  if (pending) {
    try {
      outcome = (
        await call('music.finish', {
          code: ret.error ? '' : (ret.code ?? ''),
          state: ret.state ?? '',
          verifier: pending.verifier,
          redirect: pending.redirect,
          expectedState: pending.state,
        })
      ).outcome;
    } catch {
      outcome = 'refused';
    }
  }
  // The sheet the reveal opens loads the account; a connect's own event loads it too.
  setOutcome(outcome);
  reveal();
  return outcome;
}

/**
 * A sign-in that left and came back without a code: Spotify refused the
 * redirect address (or Back was tapped on its page). `elsewhere`: the code
 * came back to another web view of the app, which finished and cleared the
 * shared copy.
 */
export function cameBackEmpty(): 'empty' | 'elsewhere' | null {
  if (held) return null;
  const p = readPending();
  if (!p || page.now() - p.at < RETURN_GRACE_MS) return null;
  let shared: string | null = null;
  try {
    shared = page.local()?.getItem(PENDING_KEY) ?? null;
  } catch {
    // None.
  }
  clearPending();
  return shared ? 'empty' : 'elsewhere';
}

function noticeEmptyReturn(): void {
  const r = cameBackEmpty();
  if (r === 'elsewhere' && page.ready()) void load({ read: false });
  else if (r === 'empty') {
    setOutcome('no-return');
    reveal();
  }
}

// the wake (MU-5 on the phone)

type Waiting = { playlist: PlaylistWire; album: ShelfAlbumWire; at: number };
let waiting: Waiting | null = null;

/** The wake ran out: the tap is let go, so the hush and the line never stay on. */
function letGo(): void {
  waiting = null;
  clearAsked();
  setPlayNote(OPEN_SPOTIFY_PHONE);
}

/** Spotify is not running: the tap is kept, Spotify is opened, and the tap plays on coming back. */
export function wakeSpotify(playlist: PlaylistWire, album: ShelfAlbumWire): void {
  const w: Waiting = { playlist, album, at: page.now() };
  waiting = w;
  setPlayNote(OPENING_SPOTIFY_PHONE);
  // The page may never leave (no Spotify on the phone): three minutes on, the same tap goes.
  page.later(() => {
    if (waiting === w) letGo();
  }, WAKE_MS);
  page.go(playlistUri(playlist.id));
}

/** Back from waking Spotify: the waiting tap plays, once; past three minutes it is let go. */
export async function playWaiting(): Promise<void> {
  const w = waiting;
  if (!w || !page.visible()) return;
  waiting = null;
  // Another tile was tapped since, or this one already plays: nothing waits any more.
  if (music().asked !== w.album.albumUri) return;
  if (page.now() - w.at > WAKE_MS) {
    letGo();
    return;
  }
  // Spotify still asleep: the state lets the tap go with the phone's line.
  await play(w.playlist, w.album, true);
}

/** Whether a tap waits on Spotify waking (for the tests). */
export const isWaiting = (): boolean => waiting !== null;

/**
 * On load, before the first render: the phone's Connect and wake take the
 * state's place, a return is taken off the address (finished later by
 * `MusicReturn`), and an empty return is noticed now and whenever the page
 * comes to the front again.
 */
export function bootMusic(
  ready: () => boolean,
  target: Pick<EventTarget, 'addEventListener'> = globalThis as unknown as EventTarget,
  doc: Pick<EventTarget, 'addEventListener'> = globalThis.document,
): Return | null {
  page.ready = ready;
  // The function names no redirect: the no-return line names the phone's own.
  setRedirect(phoneRedirect());
  setConnectStarter(startConnect);
  setNoDeviceStarter(wakeSpotify);
  const ret = takeReturn();
  if (!ret) noticeEmptyReturn();
  const again = () => {
    if (!page.visible()) return;
    noticeEmptyReturn();
    void playWaiting();
  };
  doc.addEventListener('visibilitychange', again);
  target.addEventListener('pageshow', again);
  return ret;
}

let finishing = false;

/** Rendered behind the key gate, so the code is traded with the phone key in hand. */
export function MusicReturn(props: { ret: Return | null }): null {
  const { ret } = props;
  useEffect(() => {
    if (!ret || finishing) return;
    finishing = true;
    void finishReturn(ret);
  }, [ret]);
  return null;
}

/**
 * The node unit rows call this module and the state through `musicTypes.ts`
 * (their typecheck has no DOM): this fails the web typecheck when either
 * stops answering to those shapes.
 */
export type MusicModulesHold = [
  Holds<MusicWebModule, typeof thisModule>,
  Holds<MusicStateModule, typeof stateModule>,
];
type Holds<Shape, Module extends Shape> = Module;
