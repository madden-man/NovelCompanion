import type { Digest, FillRandom } from '../shared/domain/music/pkce';
import type { MusicOutcome } from '../shared/domain/music/lines';
import type { PlaylistWire, ShelfAlbumWire } from '../shared/ipcMusic';

/**
 * A61 (MU-1, MU-5): the shapes of the phone's music modules, with no DOM in
 * them, so the node unit rows (which import `src/web/music.ts` and the music
 * state by a path held in a variable, since the node typecheck has no DOM)
 * type what they call from here. `src/web/music.ts` checks that it and the
 * state still answer to these (`MusicModulesHold`), so the rows cannot drift.
 */

/** The sign-in under way: kept across the trip to Spotify's page. */
export interface Pending {
  verifier: string;
  state: string;
  redirect: string;
  /** The hash Connect was tapped on, where the return lands. */
  back: string;
  at: number;
}

/** Spotify's answer on the address it sent the page back to. */
export interface Return {
  code?: string;
  state?: string;
  error?: string;
}

export interface KeptStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** What `src/web/music.ts` reaches of the page, swapped by the unit tests. */
export interface MusicPage {
  session: () => KeptStorage | null;
  local: () => KeptStorage | null;
  href: () => string;
  origin: () => string;
  hash: () => string;
  replace: (url: string) => void;
  /** Leaves the page: Spotify's sign-in, or `spotify:` to wake the app. */
  go: (href: string) => void;
  visible: () => boolean;
  now: () => number;
  later: (fn: () => void, ms: number) => void;
  random: FillRandom;
  subtle: () => Digest;
  /** The phone key is kept, so the function may be called. */
  ready: () => boolean;
}

type Listen = Pick<EventTarget, 'addEventListener'>;

/** `src/web/music.ts`, as the unit rows call it. */
export interface MusicWebModule {
  PENDING_KEY: string;
  WAKE_MS: number;
  page: MusicPage;
  startConnect(): Promise<void>;
  takeReturn(): Return | null;
  finishReturn(ret: Return): Promise<MusicOutcome>;
  cameBackEmpty(): 'empty' | 'elsewhere' | null;
  wakeSpotify(playlist: PlaylistWire, album: ShelfAlbumWire): void;
  playWaiting(): Promise<void>;
  isWaiting(): boolean;
  bootMusic(ready: () => boolean, target?: Listen, doc?: Listen): Return | null;
}

/** The part of the music state the unit rows read. */
export interface MusicStateView {
  status: { connected: boolean; name: string | null; redirect: string | null } | null;
  outcome: MusicOutcome | null;
  connectNote: string | null;
  asked: string | null;
  playNote: string | null;
  playing: { albumUri: string; album: string; artist: string } | null;
  playingFrom: string | null;
  playlists: PlaylistWire[] | null;
  readNote: string | null;
}

/** `workspace/music/state.ts`, as the unit rows call it. */
export interface MusicStateModule {
  music(): MusicStateView;
  setMusic(next: Partial<MusicStateView>): void;
  play(playlist: PlaylistWire, album: ShelfAlbumWire, again?: boolean): Promise<unknown>;
  choose(id: string, on: boolean): Promise<void>;
  load(opts?: { read?: boolean; once?: boolean }): Promise<void>;
  redirectFor(s: MusicStateView): string | null;
}
