import { hostname } from 'node:os';
import { pickDevice, playlistIdOf, playlistUri } from '../../shared/domain/music/spotify';
import type { DeviceTarget, PlayResult } from '../../shared/domain/music/spotify';
import {
  NOT_FOUND_LINE,
  NOT_PREMIUM_LINE,
  NO_SONG_LINE,
  NO_SONG_LINE_PHONE,
  OPEN_SPOTIFY_MAC,
} from '../../shared/domain/music/lines';
import type { PlayingWire } from '../../shared/ipcMusic';
import { withTokens } from './connect';
import type { Broadcast } from './connect';
import type { Spotify } from './spotify';
import type { MusicStore } from './store';

/**
 * A61 (MU-5, MU-6): a cover plays, on this device's own Spotify. The Mac
 * finds its Computer by its host name; with no device listed it opens
 * `spotify:playlist:<id>` through the host (main builds the string, so the
 * pasted-link allowlist is not involved) and plays once a device appears,
 * within twelve seconds. The function never wakes: it answers `no-device`
 * and the phone wakes Spotify itself.
 */

/** How often the Mac asks for devices while Spotify wakes. */
export const WAKE_POLL_MS = 1500;
/** How long the Mac waits for Spotify to wake. */
export const WAKE_WAIT_MS = 12_000;

export type PlayOutcome = PlayResult | 'no-song';

export interface PlayDeps {
  store: MusicStore;
  spotify: Spotify;
  broadcast: Broadcast;
  /** Where the play goes: the desk (with this Mac's host name) or the phone. */
  target: DeviceTarget;
  /** Opens `spotify:` on the Mac; null where Spotify cannot be woken (the function). */
  wake: ((url: string) => Promise<void>) | null;
  pollMs?: number;
  waitMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  gatewayWaitMs?: number;
  /** False on the function: a 5xx gets one look and no second play, inside Netlify's 10 s. */
  retryGateway?: boolean;
}

/** The desk's target: the Computer named like this Mac. */
export const deskTarget = (): DeviceTarget => ({ kind: 'desk', hostName: hostname() });

/** The plain line for a play's result on the Mac; null when it played. */
export function playNote(result: PlayOutcome, desk: boolean): string | null {
  switch (result) {
    case 'playing':
      return null;
    case 'no-device':
      return desk ? OPEN_SPOTIFY_MAC : null;
    case 'not-found':
      return NOT_FOUND_LINE;
    case 'not-premium':
      return NOT_PREMIUM_LINE;
    case 'no-song':
      // The phone reads no playlist: the line sends him to the Mac.
      return desk ? NO_SONG_LINE : NO_SONG_LINE_PHONE;
  }
}

/** Play a kept playlist from one of its albums. A refusal Spotify names throws its plain line. */
export async function playShelfAlbum(
  deps: PlayDeps,
  playlistId: string,
  albumUri: string,
): Promise<PlayOutcome> {
  const playlist = (await deps.store.playlists()).find((p) => p.id === playlistId);
  const row = playlist
    ? (await deps.store.shelf(playlistId)).find((r) => r.albumUri === albumUri)
    : undefined;
  if (!playlist || !row || (!row.firstTrackUri && row.firstTrackAt === null)) return 'no-song';
  const uri = playlist.uri || playlistUri(playlist.id);
  const album = {
    albumUri,
    firstTrackUri: row.firstTrackUri,
    ...(row.firstTrackAt === null ? {} : { firstTrackAt: row.firstTrackAt }),
  };
  const ctx = { store: deps.store, spotify: deps.spotify, broadcast: deps.broadcast };
  const play = () =>
    withTokens(ctx, (t) =>
      deps.spotify.playAlbum(t, uri, album, deps.target, deps.gatewayWaitMs, deps.retryGateway),
    );
  const first = await play();
  if (first !== 'no-device' || !deps.wake) return first;
  deps.broadcast('music.waking', { playlistId, albumUri });
  await deps.wake(playlistUri(playlist.id));
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const poll = deps.pollMs ?? WAKE_POLL_MS;
  const now = deps.now ?? Date.now;
  const until = now() + (deps.waitMs ?? WAKE_WAIT_MS);
  while (now() < until) {
    await sleep(poll);
    const listed = await withTokens(ctx, (t) => deps.spotify.devices(t)).catch(() => []);
    if (pickDevice(listed, deps.target)) return await play();
  }
  return 'no-device';
}

/**
 * What is playing now (MU-6). Its album is kept on no shelf when it is on
 * none, so `music.cover` can answer its cover as FlowState's `keepCover` does.
 */
export async function nowPlayingWire(
  deps: Pick<PlayDeps, 'store' | 'spotify' | 'broadcast'>,
): Promise<PlayingWire | null> {
  const ctx = { store: deps.store, spotify: deps.spotify, broadcast: deps.broadcast };
  const np = await withTokens(ctx, (t) => deps.spotify.nowPlaying(t));
  if (!np) return null;
  // Every 20 s on each side: an album already kept with its cover address is not written again.
  const kept = await deps.store.album(np.albumUri).catch(() => null);
  if (!kept?.coverUrl) {
    await deps.store
      .keepAlbum({
        albumUri: np.albumUri,
        album: np.album,
        artist: np.artist,
        coverUrl: np.coverUrl || null,
      })
      .catch(() => undefined);
  }
  return {
    albumUri: np.albumUri,
    album: np.album,
    artist: np.artist,
    coverUrl: np.coverUrl || null,
    isPlaying: np.isPlaying,
    playlistId: playlistIdOf(np.contextUri),
  };
}
