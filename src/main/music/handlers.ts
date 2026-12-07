import { join } from 'node:path';
import { loopbackRedirect, LOOPBACK_PORT } from '../../shared/domain/music/spotify';
import {
  EXPIRED_LINE,
  NOT_CONNECTED_LINE,
  NO_ANSWER_LINE,
  UNREADABLE_LINE,
  refusalLine,
} from '../../shared/domain/music/lines';
import { FakeSpotify, MUSIC_TEST_ENV } from '../../shared/ipcMusic';
import type { PlaylistWire } from '../../shared/ipcMusic';
import type { Store } from '../db';
import type { Host } from '../host/types';
import type { Handler } from '../ipc/validate';
import {
  MUSIC_SEAM,
  NotConnected,
  finishSignIn,
  loopbackWaiting,
  startLoopbackConnect,
  stopLoopback,
} from './connect';
import type { Broadcast, MusicSeam } from './connect';
import { Covers } from './covers';
import { FakeSpotifyServer } from './fake';
import { deskTarget, nowPlayingWire, playNote, playShelfAlbum } from './play';
import { MusicReader } from './reads';
import {
  ApiError,
  FUNCTION_PLAY_DEADLINE_MS,
  FUNCTION_PLAY_TIMEOUT_MS,
  FUNCTION_TIMEOUT_MS,
  OfflineError,
  TokenError,
  UnreadableError,
  createSpotify,
} from './spotify';
import { musicStoreFor } from './store';
import type { MusicStore, PlaylistRow } from './store';

/**
 * A61 (MU-1 to MU-6, MU-10): the bible-free music handlers, over the app's
 * own `music_*` collections behind `MusicStore`, for the Electron host and
 * the function alike. The desk channels (`music.connect`, `music.choose`,
 * `music.read`) are in the table on both; the function serves phone channels
 * only. `music.heard` and `music.heardList` are in `bibleHandlers.ts`.
 */

export { MUSIC_TEST_ENV };

export type MusicChannel =
  | 'music.status'
  | 'music.connect'
  | 'music.finish'
  | 'music.disconnect'
  | 'music.playlists'
  | 'music.choose'
  | 'music.read'
  | 'music.shelf'
  | 'music.cover'
  | 'music.play'
  | 'music.now';

export interface MusicOptions {
  /** True when the test seams are honoured (the environment's fake is read only then). */
  seams: boolean;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  /** The port the Mac's sign-in listens on; 8471. */
  port?: number;
}

const playlistWire = (r: PlaylistRow): PlaylistWire => ({
  id: r.id,
  name: r.name,
  uri: r.uri,
  order: r.order,
  chosen: r.chosen,
  snapshotId: r.snapshotId,
  readAt: r.readAt,
  coverUrl: r.coverUrl,
});

/** A play's failure in one plain line, as FlowState says it. */
function playFailure(e: unknown): string {
  if (e instanceof NotConnected) return NOT_CONNECTED_LINE;
  if (e instanceof TokenError && e.code === 'invalid_grant') return EXPIRED_LINE;
  if (e instanceof OfflineError) return e.message;
  if (e instanceof UnreadableError) return UNREADABLE_LINE;
  if (e instanceof ApiError) return refusalLine(e.status);
  return NO_ANSWER_LINE;
}

export interface Music {
  handlers: { [C in MusicChannel]: Handler<C> };
  /** test.music: set or take away the fake Spotify, and start afresh (no pause, no chain, no queue). */
  setFake(spec: FakeSpotify | null): void;
}

export function musicHandlers(
  host: Host,
  requireStore: () => Promise<Store>,
  broadcast: Broadcast,
  opts: MusicOptions,
): Music {
  const env = opts.env ?? process.env;
  let fake: FakeSpotifyServer | null = null;
  let seam: MusicSeam | null = null;
  const fetchNow: typeof fetch = (input, init) =>
    fake ? fake.fetch(input, init) : (opts.fetchImpl ?? fetch)(input, init);
  // The function answers inside Netlify's 10 s: shorter waits there (FUNCTION_* in spotify.ts).
  const spotify = createSpotify({
    fetchImpl: fetchNow,
    ...(host.hosted
      ? { timeoutMs: FUNCTION_TIMEOUT_MS, playTimeoutMs: FUNCTION_PLAY_TIMEOUT_MS }
      : {}),
  });
  const covers = new Covers({
    dir: host.userData ? join(host.userData, 'covers') : null,
    fetchCover: (url) => spotify.fetchCover(url),
  });
  const store = async (): Promise<MusicStore> => musicStoreFor((await requireStore()).db);
  const reader = new MusicReader({ store, spotify, broadcast, covers });
  const now = () => Date.now();
  const ctx = async () => ({ store: await store(), spotify, broadcast, now });

  /** Under a fake nothing leaves the process: a link opened is kept on the seam. */
  const openLink = (): ((url: string) => Promise<void>) | null =>
    fake
      ? async (url) => {
          seam?.opened.push(url);
          if (url.startsWith('spotify:')) fake?.wake();
        }
      : host.openExternal;

  function setFake(spec: FakeSpotify | null): void {
    stopLoopback();
    reader.reset();
    covers.reset();
    fake = spec ? new FakeSpotifyServer(structuredClone(spec)) : null;
    seam = spec ? { url: null, state: null, port: null, opened: [] } : null;
    (globalThis as Record<string, unknown>)[MUSIC_SEAM] = seam ?? undefined;
  }

  if (opts.seams && env[MUSIC_TEST_ENV]) {
    setFake(FakeSpotify.parse(JSON.parse(env[MUSIC_TEST_ENV] as string)));
  }

  const handlers: Music['handlers'] = {
    'music.status': async () => {
      const acct = await (await store()).account();
      return {
        connected: !!acct,
        name: acct?.name ?? null,
        redirect: host.hosted ? null : (loopbackWaiting() ?? loopbackRedirect(LOOPBACK_PORT)),
        reading: reader.reading,
      };
    },
    'music.connect': async () =>
      startLoopbackConnect({
        ...(await ctx()),
        port: fake ? 0 : (opts.port ?? LOOPBACK_PORT),
        openExternal: openLink(),
        subtle: globalThis.crypto.subtle,
        random: (bytes) => globalThis.crypto.getRandomValues(bytes),
        seam,
      }),
    'music.finish': async ({ code, state, verifier, redirect, expectedState }) =>
      finishSignIn({ code, state, verifier, redirect, expectedState }, await ctx()),
    'music.disconnect': async () => {
      await (await store()).saveAccount(null);
      broadcast('music.changed', { connected: false, name: null, outcome: 'disconnected' });
      return {};
    },
    'music.playlists': async () => ({
      playlists: (await (await store()).playlists()).map(playlistWire),
    }),
    'music.choose': async ({ id, chosen }) => ({
      playlists: (await reader.choose(id, chosen)).map(playlistWire),
    }),
    'music.read': ({ once }) => reader.read({ once: once ?? false }),
    'music.shelf': async ({ playlistId }) => {
      const rows = await (await store()).shelf(playlistId);
      const kept = await Promise.all(rows.map((r) => covers.hasFresh(r.albumUri)));
      return {
        albums: rows.map((r, i) => ({
          albumUri: r.albumUri,
          album: r.album,
          artist: r.artist,
          order: r.order,
          firstTrackUri: r.firstTrackUri,
          firstTrackAt: r.firstTrackAt,
          hasCover: kept[i] ?? false,
        })),
      };
    },
    'music.cover': async ({ albumUri }) => ({
      dataUrl: await covers.coverDataUrl(await store(), albumUri),
    }),
    'music.play': async ({ playlistId, albumUri }) => {
      const desk = !host.hosted;
      // The function's play is one clock from the request's start (FUNCTION_PLAY_DEADLINE_MS).
      const until = desk ? null : now() + FUNCTION_PLAY_DEADLINE_MS;
      try {
        const result = await playShelfAlbum(
          {
            ...(await ctx()),
            ...(until === null ? {} : { spotify: spotify.within(until) }),
            target: desk ? deskTarget() : { kind: 'phone' },
            wake: desk ? openLink() : null,
            retryGateway: desk,
          },
          playlistId,
          albumUri,
        );
        return { result, note: playNote(result, desk) };
      } catch (e) {
        return { result: 'refused' as const, note: playFailure(e) };
      }
    },
    // A missed look is missed; the next is 20 s away (MU-6).
    'music.now': async () => ({
      playing: await nowPlayingWire(await ctx()).catch(() => null),
    }),
  };
  return { handlers, setFake };
}
