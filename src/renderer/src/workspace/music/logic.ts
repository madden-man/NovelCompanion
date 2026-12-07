import type { HeardAlbum } from '../../../../shared/musicMeta';
import type { AlbumRef } from '../../../../shared/ipcMusic';
import {
  EXPIRED_LINE,
  NO_SIGN_IN_LINE,
  REFUSED_LINE,
  outcomeLine,
  portInUseLine,
} from '../../../../shared/domain/music/lines';
import type { MusicOutcome } from '../../../../shared/domain/music/lines';

/**
 * A61 (MU-4, MU-6, MU-7): the pure pieces of the desk's music state, kept
 * apart so the unit tests read them without a window.
 */

/** The grid's empty shelf (EX-8), kept here too for the readers that import it from logic. */
export { NOTHING_READ } from '../../../../shared/domain/music/lines';

/** How many covers a strip shows, and how many of a grid's first tiles a deal pairs with them. */
export const STRIP = 6;

/**
 * The small cover beside Music (MU-4, MU-6, MU-7): the album the chapter
 * being written heard, when it has one, else what is playing.
 */
export function smallCoverAlbum(
  heard: readonly HeardAlbum[],
  chapterId: string | null | undefined,
  playing: AlbumRef | null,
): AlbumRef | null {
  const own = chapterId ? heard.find((h) => h.chapterId === chapterId) : undefined;
  if (own) return { albumUri: own.albumUri, album: own.album, artist: own.artist };
  return playing;
}

/** Chapters with this album (MU-7): every chapter that heard it, newest first. */
export function chaptersWithAlbum(heard: readonly HeardAlbum[], albumUri: string): HeardAlbum[] {
  return heard
    .filter((h) => h.albumUri === albumUri)
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

/**
 * MU-3: a cover asked for when its tile comes near, never more than `limit`
 * asks at once; a second ask for the same album shares the first.
 */
export function coverQueue(
  fetchCover: (albumUri: string) => Promise<string | null>,
  limit = 4,
): { ask(albumUri: string): Promise<string | null>; inFlight(): number } {
  const shared = new Map<string, Promise<string | null>>();
  const waiting: (() => void)[] = [];
  let running = 0;
  const next = () => {
    if (running >= limit) return;
    const go = waiting.shift();
    if (go) go();
  };
  return {
    ask(albumUri) {
      const had = shared.get(albumUri);
      if (had) return had;
      const p = new Promise<string | null>((resolve) => {
        waiting.push(() => {
          running++;
          void fetchCover(albumUri)
            .catch(() => null)
            .then((url) => {
              running--;
              shared.delete(albumUri);
              next();
              resolve(url);
            });
        });
      });
      shared.set(albumUri, p);
      next();
      return p;
    },
    inFlight: () => running,
  };
}

/** A line that says a refusal: Spotify refused or ended it, or the sign-in could not start. */
function refusal(line: string): boolean {
  if (line === REFUSED_LINE || line === EXPIRED_LINE || line === NO_SIGN_IN_LINE) return true;
  const port = /^Port (\d+) /.exec(line);
  return !!port && line === portInUseLine(Number(port[1]));
}

/**
 * The one plain line under the Spotify row (MU-1, MU-9): the outcome's line,
 * or what Connect answered when it could not start. Only a refusal reads in
 * `critical-ink`; a sign-in already under way or a failed load is `ink-2`.
 */
export function accountNote(
  outcome: MusicOutcome | null,
  redirect: string | null,
  connectNote: string | null,
): { text: string; refusal: boolean } {
  if (connectNote) return { text: connectNote, refusal: refusal(connectNote) };
  const text = outcomeLine(outcome, redirect ?? '');
  return { text, refusal: outcome === 'refused' || outcome === 'expired' };
}
