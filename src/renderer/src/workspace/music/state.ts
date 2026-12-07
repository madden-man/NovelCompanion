import { useSyncExternalStore } from 'react';
import type { AlbumRef, PlaylistWire, ShelfAlbumWire } from '../../../../shared/ipcMusic';
import type { HeardAlbum } from '../../../../shared/musicMeta';
import type { MusicOutcome } from '../../../../shared/domain/music/lines';
import {
  NO_ANSWER_LINE,
  OPENING_SPOTIFY,
  OPEN_SPOTIFY_PHONE,
} from '../../../../shared/domain/music/lines';
import type { Response } from '../../../../shared/ipc';
import { call, plainError } from '../../api';
import { coverQueue } from './logic';

/**
 * A61 (MU-4 to MU-7, MU-9): the music state for the desk and the phone, one
 * module store read through `useSyncExternalStore` (as `capabilities.ts`
 * is), so the phone renders the same panel with no provider to mount. Every
 * Spotify call is in main or the function; this calls the channels and keeps
 * what they answer. Ported from FlowState's `src/ui/music/state.ts`.
 */

export interface MusicState {
  /** The account, once `music.status` answered. */
  status: { connected: boolean; name: string | null; redirect: string | null } | null;
  /** How the last sign-in, or the session, came out (`music.changed`, or the phone's return). */
  outcome: MusicOutcome | null;
  /** What `music.connect` answered when it could not start ("A sign-in is already under way"). */
  connectNote: string | null;
  /** Every kept playlist, in Spotify's order; the chosen ones are the list. null until loaded. */
  playlists: PlaylistWire[] | null;
  /** Each loaded playlist's shelf, by playlist id. */
  shelves: Record<string, ShelfAlbumWire[]>;
  /** Each answered cover, by album uri, as a `data:` url. */
  covers: Record<string, string>;
  /** The grid showing; null is the list. */
  openPlaylist: string | null;
  /** What Spotify plays, as a click or the poll last saw it. */
  playing: AlbumRef | null;
  /** The playlist it plays from, when it is one. */
  playingFrom: string | null;
  /** The one plain line of a click. */
  playNote: string | null;
  /** The quiet reading line ("reading master (ii)"), never a spinner. */
  readingLine: string | null;
  /** The one plain line of a read (a pause, a refusal). */
  readNote: string | null;
  /** The album a click waits on, until Spotify answers. */
  asked: string | null;
  /** The open bible's chapter albums, newest first. */
  heard: HeardAlbum[];
  /** Chapters with this album, when the popover shows it. */
  albumFor: AlbumRef | null;
  /** The popover (the phone: its sheet) is open. */
  open: boolean;
  /** The hush (motion.ts): the album a click chose while the others are hushed. */
  hushed: string | null;
  /** The album whose cover is travelling to the small cover (motion.ts). */
  flying: string | null;
}

const EMPTY: MusicState = {
  status: null,
  outcome: null,
  connectNote: null,
  playlists: null,
  shelves: {},
  covers: {},
  openPlaylist: null,
  playing: null,
  playingFrom: null,
  playNote: null,
  readingLine: null,
  readNote: null,
  asked: null,
  heard: [],
  albumFor: null,
  open: false,
  hushed: null,
  flying: null,
};

let state: MusicState = EMPTY;
const listeners = new Set<() => void>();

/** Read the state now, outside React. */
export const music = (): MusicState => state;

/** Change the state and tell every reader. */
export function setMusic(next: Partial<MusicState>): void {
  state = { ...state, ...next };
  for (const fn of [...listeners]) fn();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  listen();
  return () => listeners.delete(fn);
}

/** The music state, for a component. */
export function useMusic(): MusicState {
  return useSyncExternalStore(subscribe, music);
}

// the events

let listening = false;
function listen(): void {
  if (listening || typeof window === 'undefined' || !window.api?.on) return;
  listening = true;
  window.api.on('music.changed', (p) => {
    const was = state.status;
    setMusic({
      status: { connected: p.connected, name: p.name, redirect: was?.redirect ?? ownRedirect },
      outcome: p.outcome,
      connectNote: null,
      ...(p.connected ? {} : { playing: null, playingFrom: null, asked: null }),
    });
    // A sign-in that has just landed reads the list and the ticked playlists, as FlowState does.
    if (p.connected) {
      void load().then(() => (p.outcome === 'connected' && canRead ? readAgain() : undefined));
    }
  });
  window.api.on('music.reading', (p) => {
    const ended = state.readingLine !== null && p.line === null;
    setMusic({ readingLine: p.line, readNote: p.note });
    if (ended) void loadLists();
  });
  window.api.on('music.shelf', (p) => {
    if (state.playlists?.some((l) => l.id === p.playlistId && l.chosen)) {
      void loadShelf(p.playlistId);
    }
  });
  window.api.on('music.waking', () => {
    setMusic({ playNote: OPENING_SPOTIFY });
  });
}

// loading

/** Whether this client may read playlists (a desk channel); set by the latest `load`. */
let canRead = false;
/**
 * The chapters `music.heard` was asked for since the last `load()`: each is
 * asked once until `load()` runs again, which empties it (a chapter `heard`
 * already holds is never asked).
 */
let heardAsked = new Set<string>();

async function loadShelf(playlistId: string): Promise<void> {
  try {
    const { albums } = await call('music.shelf', { playlistId });
    setMusic({ shelves: { ...state.shelves, [playlistId]: albums } });
  } catch {
    // Kept as it was; the next read shows it.
  }
}

async function loadLists(): Promise<void> {
  try {
    const { playlists } = await call('music.playlists', {});
    setMusic({ playlists });
    await Promise.all(playlists.filter((p) => p.chosen).map((p) => loadShelf(p.id)));
  } catch {
    // Kept as it was.
  }
}

async function loadHeard(): Promise<void> {
  try {
    const { heard } = await call('music.heardList', {});
    setMusic({ heard });
  } catch {
    // No bible open: no chapter has an album here.
    setMusic({ heard: [] });
  }
}

/**
 * The account, the playlists, the chosen shelves and the chapters' albums.
 * `read`: this client may read playlists (the desk), so the list is read
 * once per launch when Music or Settings first asks (`music.read` `once`).
 */
export async function load(opts: { read?: boolean; once?: boolean } = {}): Promise<void> {
  listen();
  if (opts.read !== undefined) canRead = opts.read;
  heardAsked = new Set();
  try {
    const s = await call('music.status', {});
    setMusic({
      status: { connected: s.connected, name: s.name, redirect: s.redirect ?? ownRedirect },
      readingLine: s.reading.line,
      readNote: s.reading.note,
    });
    await Promise.all([loadLists(), loadHeard()]);
    if (s.connected && canRead && opts.once) {
      const r = await call('music.read', { once: true });
      if (!r.started && r.note) setMusic({ readNote: r.note });
    }
  } catch (e) {
    setMusic({ connectNote: plainError(e) });
  }
}

// the account

/**
 * The address Spotify sends a sign-in back to, when `music.status` names
 * none: the function knows no redirect of the phone's, so the phone gives
 * its own at boot. The no-return line always reads it through `redirectFor`.
 */
let ownRedirect: string | null = null;

/** The phone's redirect (its site's origin), kept for the no-return line. */
export function setRedirect(redirect: string | null): void {
  ownRedirect = redirect;
  if (state.status && !state.status.redirect) {
    setMusic({ status: { ...state.status, redirect } });
  }
}

/** The redirect the no-return line names: the host's, else the one the phone gave. */
export const redirectFor = (s: MusicState): string | null => s.status?.redirect ?? ownRedirect;

type ConnectStarter = () => Promise<void>;

/** The desk's Connect: the loopback sign-in in main; its outcome comes as `music.changed`. */
const deskConnect: ConnectStarter = async () => {
  const r = await call('music.connect', {});
  if (!r.ok) setMusic({ connectNote: r.message });
};
let connectStarter: ConnectStarter = deskConnect;

/** The phone signs in its own way (leaving for Spotify's page): it sets its starter here. */
export function setConnectStarter(fn: ConnectStarter | null): void {
  connectStarter = fn ?? deskConnect;
}

/** The phone's return, or any outcome said from outside: the one plain line under the row. */
export function setOutcome(outcome: MusicOutcome | null): void {
  setMusic({ outcome, connectNote: null });
}

export async function connect(): Promise<void> {
  setMusic({ outcome: null, connectNote: null });
  try {
    await connectStarter();
  } catch (e) {
    setMusic({ connectNote: plainError(e) });
  }
}

export async function disconnect(): Promise<void> {
  try {
    await call('music.disconnect', {});
    setMusic({
      status: { connected: false, name: null, redirect: state.status?.redirect ?? ownRedirect },
      playing: null,
      playingFrom: null,
      asked: null,
      outcome: null,
      connectNote: null,
    });
  } catch (e) {
    setMusic({ connectNote: plainError(e) });
  }
}

// the playlists (the desk)

/** A tick in Settings: a newly ticked playlist is read at once in main; unticking keeps its covers. */
export async function choose(id: string, on: boolean): Promise<void> {
  // The tick shows at once; main's answer follows, and a refusal puts it back.
  const before = state.playlists;
  setMusic({
    playlists: state.playlists?.map((p) => (p.id === id ? { ...p, chosen: on } : p)) ?? null,
  });
  try {
    const { playlists } = await call('music.choose', { id, chosen: on });
    setMusic({ playlists, readNote: on ? null : state.readNote });
    if (on) await loadShelf(id);
  } catch (e) {
    setMusic({ playlists: before, readNote: plainError(e) });
  }
}

/** Read again: the list, then every ticked playlist; a pause or a running read only says so. */
export async function readAgain(): Promise<void> {
  if (state.readingLine) return;
  try {
    const r = await call('music.read', {});
    setMusic({ readNote: r.started ? null : r.note });
  } catch (e) {
    setMusic({ readNote: plainError(e) });
  }
}

/** Show a playlist's grid, or the list (null). */
export function open(playlistId: string | null): void {
  setMusic({ openPlaylist: playlistId, playNote: null });
  if (playlistId && !state.shelves[playlistId]) void loadShelf(playlistId);
}

// the popover

/** Music: the popover on the list (FlowState's tapMusic). */
export function openMusic(opts: { read?: boolean } = {}): void {
  setMusic({ open: true, openPlaylist: null, albumFor: null, playNote: null });
  void load({ read: opts.read ?? canRead, once: true });
}

/** The small cover: the popover on Chapters with this album. */
export function showAlbum(album: AlbumRef): void {
  setMusic({ open: true, albumFor: album });
}

export function closeMusic(): void {
  setMusic({ open: false, albumFor: null });
}

/** Chapters with this album back to the panel. */
export function backToPanel(): void {
  setMusic({ albumFor: null });
}

// the covers

const queue = coverQueue(async (albumUri) => {
  const { dataUrl } = await call('music.cover', { albumUri });
  return dataUrl;
});

/** A tile or a strip cell near the fold with no cover: ask for it (four at a time). */
export async function coverNear(albumUri: string): Promise<string | null> {
  const had = state.covers[albumUri];
  if (had) return had;
  const url = await queue.ask(albumUri);
  if (url && state.covers[albumUri] !== url) {
    setMusic({ covers: { ...state.covers, [albumUri]: url } });
  }
  return url;
}

// playing

type Played = Response<'music.play'>;
type NoDevice = (playlist: PlaylistWire, album: ShelfAlbumWire) => void;
let noDevice: NoDevice | null = null;

/**
 * The phone wakes Spotify itself: `music.play` on the function answers
 * `no-device` with no note, and this is called with the click (the desk's
 * main already woke Spotify and its note is the final line).
 */
export function setNoDeviceStarter(fn: NoDevice | null): void {
  noDevice = fn;
}

/** The one plain line of a click, said from outside (the phone's wake). */
export function setPlayNote(note: string | null): void {
  setMusic({ playNote: note });
}

/** Let go of the album a click waited on (a flight that landed, a wake that ran out). */
export function clearAsked(): void {
  if (state.asked !== null) setMusic({ asked: null });
}

/**
 * A cover clicked (FlowState's `play`): the request leaves first; `asked`
 * holds the album until Spotify answers. Playing sets what plays and where
 * from; anything else is the one plain line, shown as main wrote it (never
 * through `plainError`: the status in brackets is the line). `again`: the
 * phone's click played on coming back from waking Spotify.
 */
export async function play(
  playlist: PlaylistWire,
  album: ShelfAlbumWire,
  again = false,
): Promise<Played | null> {
  setMusic({ playNote: null, ...(again ? {} : { asked: album.albumUri }) });
  let r: Played;
  try {
    r = await call('music.play', { playlistId: playlist.id, albumUri: album.albumUri });
  } catch {
    setMusic({ asked: null, playNote: NO_ANSWER_LINE });
    return null;
  }
  if (r.result === 'playing') {
    // The poll may have seen it with no playlist: that is the same album playing.
    const same =
      state.playing?.albumUri === album.albumUri &&
      (state.playingFrom === playlist.id || state.playingFrom === null);
    setMusic({
      playingFrom: playlist.id,
      playing: { albumUri: album.albumUri, album: album.album, artist: album.artist },
      playNote: null,
      // The album already playing, clicked again: nothing travels a second time.
      ...(same ? { asked: null } : {}),
    });
  } else if (r.result === 'no-device' && r.note === null && noDevice && !again) {
    noDevice(playlist, album);
  } else {
    // The phone's tap played on coming back and Spotify still sleeps: the phone's own line.
    const asleep = again && r.result === 'no-device' && r.note === null;
    setMusic({ asked: null, playNote: asleep ? OPEN_SPOTIFY_PHONE : r.note });
  }
  return r;
}

// what is playing (MU-6)

/** How often what is playing is read while the window is in front and connected. */
export const POLL_MS = 20_000;

/**
 * Writes the chapter's first album (`music.heard`, a bible write); answers
 * null when the chapter has one already. The poll's caller supplies it, so
 * it is never sent while the bible is read-only (ARCH-6).
 */
export type HeardWrite = (chapterId: string, album: AlbumRef) => Promise<HeardAlbum | null>;

/** One look at what is playing; the first album heard while a chapter is picked is written onto it, once. */
export async function pollOnce(
  chapterId: string | null | undefined,
  write?: HeardWrite,
): Promise<void> {
  if (!state.status?.connected) return;
  let now: Response<'music.now'>['playing'];
  try {
    now = (await call('music.now', {})).playing;
  } catch {
    return; // A missed look is missed; the next is 20 s away.
  }
  if (!now?.isPlaying) return;
  const album = { albumUri: now.albumUri, album: now.album, artist: now.artist };
  setMusic({
    playing: album,
    ...(now.playlistId ? { playingFrom: now.playlistId } : {}),
  });
  if (chapterId && write) await noteHeard(chapterId, album, write);
}

/** The chapter's first album (MU-7): asked once per chapter per load; main answers null when it has one. */
export async function noteHeard(
  chapterId: string,
  album: AlbumRef,
  write: HeardWrite,
): Promise<void> {
  if (heardAsked.has(chapterId) || state.heard.some((h) => h.chapterId === chapterId)) return;
  heardAsked.add(chapterId);
  try {
    const heard = await write(chapterId, album);
    if (heard) setMusic({ heard: [heard, ...state.heard] });
    else await loadHeard();
  } catch {
    heardAsked.delete(chapterId);
  }
}

/**
 * The poll: at once and every 20 s while the window is visible and the
 * account connected. Hidden, the interval stops; visible again, it looks at
 * once and starts again. Returns its stop.
 */
export function startPoll(
  chapterId: () => string | null | undefined,
  write?: HeardWrite,
): () => void {
  let t: ReturnType<typeof setInterval> | undefined;
  const look = () => {
    if (state.status?.connected) void pollOnce(chapterId(), write);
  };
  const run = () => {
    clearInterval(t);
    t = undefined;
    if (document.visibilityState !== 'visible') return;
    look();
    t = setInterval(look, POLL_MS);
  };
  run();
  document.addEventListener('visibilitychange', run);
  return () => {
    clearInterval(t);
    document.removeEventListener('visibilitychange', run);
  };
}
