import { z } from 'zod';
import { HeardAlbum } from './musicMeta';

/**
 * A61 (MU-1 to MU-7, MU-10): the music channels. Every Spotify call and
 * every cover fetch runs in main or in the function (the renderer has no
 * network); covers come back as `data:` urls. `music.connect`,
 * `music.choose`, `music.read` and `test.music` are desk channels; the rest
 * are phone channels, bible-free but for `music.heard` (the one bible write)
 * and `music.heardList`.
 */

const Id = z.string().min(1).max(200);

export const PlaylistWire = z.strictObject({
  id: Id,
  name: z.string(),
  uri: z.string(),
  /** Its place in Spotify's list. */
  order: z.int().min(0),
  chosen: z.boolean(),
  /** The snapshot its shelf was read at; '' when never read. */
  snapshotId: z.string(),
  /** When its shelf was last read (ISO); null when never. */
  readAt: z.string().nullable(),
  /** Where Spotify keeps the playlist's own image; never fetched by the renderer. */
  coverUrl: z.string().nullable(),
});
export type PlaylistWire = z.output<typeof PlaylistWire>;

export const ShelfAlbumWire = z.strictObject({
  albumUri: Id,
  album: z.string(),
  artist: z.string(),
  /** First-song order on this playlist. */
  order: z.int().min(0),
  firstTrackUri: z.string(),
  /** The first song's place in the playlist; null on a row read before places were kept. */
  firstTrackAt: z.int().min(0).nullable(),
  /** A fresh cover is kept on this host (always false on the function). */
  hasCover: z.boolean(),
});
export type ShelfAlbumWire = z.output<typeof ShelfAlbumWire>;

export const AlbumRef = z.strictObject({
  albumUri: Id,
  album: z.string().max(500),
  artist: z.string().max(500),
});
export type AlbumRef = z.output<typeof AlbumRef>;

export const PlayingWire = z.strictObject({
  albumUri: Id,
  album: z.string(),
  artist: z.string(),
  coverUrl: z.string().nullable(),
  isPlaying: z.boolean(),
  /** The playlist it plays from (the `context` uri), when it is a playlist. */
  playlistId: z.string().nullable(),
});
export type PlayingWire = z.output<typeof PlayingWire>;

/**
 * `refused`: Spotify said no for another reason, or could not be reached; the
 * note says it ("Spotify did not play it (502)"). A thrown error could not
 * carry that line, since a status in brackets reads as raw (NF-3).
 */
export const PlayResultWire = z.enum([
  'playing',
  'no-device',
  'not-premium',
  'not-found',
  'no-song',
  'refused',
]);

export const MusicOutcomeWire = z.enum([
  'connected',
  'declined',
  'refused',
  'no-return',
  'expired',
  'disconnected',
]);

const DeviceWire = z.strictObject({
  id: z.string().min(1),
  name: z.string(),
  type: z.string(),
  isActive: z.boolean().default(false),
  isRestricted: z.boolean().default(false),
});

const NowPlayingWire = z.strictObject({
  albumUri: z.string().min(1),
  album: z.string(),
  artist: z.string(),
  coverUrl: z.string().default(''),
  isPlaying: z.boolean().default(true),
  contextUri: z.string().optional(),
});

/**
 * Where the test seams are honoured, a `FakeSpotify` as JSON in this
 * variable is set at start (the web test server passes it to the function,
 * which has no `test.music`).
 */
export const MUSIC_TEST_ENV = 'NOVEL_COMPANION_TEST_MUSIC';

/**
 * A61 (MU-10, D10), tests only: the Spotify `test.music` puts in the
 * process. `src/main/music/fake.ts` answers every url the real layer asks
 * from it; nothing reaches Spotify.
 */
export const FakeSpotify = z.strictObject({
  account: z.strictObject({ id: z.string().min(1), name: z.string() }),
  playlists: z
    .array(
      z.strictObject({
        id: z.string().min(1),
        name: z.string(),
        uri: z.string().default(''),
        snapshotId: z.string().default('s1'),
        ownerId: z.string().nullable().default(null),
        total: z.int().min(0).default(0),
        imageUrl: z.string().default(''),
      }),
    )
    .default([]),
  items: z
    .record(
      z.string(),
      z.array(
        z.strictObject({
          uri: z.string().min(1),
          albumUri: z.string().min(1),
          album: z.string(),
          artist: z.string(),
          imageUrl: z.string().default(''),
          type: z.string().optional(),
        }),
      ),
    )
    .default({}),
  devices: z.array(DeviceWire).default([]),
  /** What `PUT /me/player/play` answers; a number is that status with a reason that names nothing. */
  play: z
    .union([z.enum(['playing', 'no-device', 'not-premium', 'not-found', 'gateway']), z.int()])
    .default('playing'),
  /** Opening `spotify:` lists a Computer device, as a woken Spotify would. */
  playAfterWake: z.boolean().optional(),
  now: NowPlayingWire.nullable().default(null),
  coverPng: z.literal('tiny').default('tiny'),
});
export type FakeSpotify = z.output<typeof FakeSpotify>;
export type FakeSpotifyInput = z.input<typeof FakeSpotify>;

const ReadingWire = z.strictObject({ line: z.string().nullable(), note: z.string().nullable() });

export const musicContract = {
  /** The account: connected and its name; `redirect` is the Mac's loopback address (null on the function). */
  'music.status': {
    request: z.strictObject({}),
    response: z.strictObject({
      connected: z.boolean(),
      name: z.string().nullable(),
      redirect: z.string().nullable(),
      /** The quiet reading line and the one plain line, as `music.reading` last said them. */
      reading: ReadingWire,
    }),
  },
  /** Desk: start the loopback sign-in and open Spotify's page; the outcome comes as `music.changed`. */
  'music.connect': {
    request: z.strictObject({}),
    response: z.strictObject({ ok: z.boolean(), message: z.string().nullable() }),
  },
  /** The phone's return: trade the code (an empty code is Spotify's `error`, declined). */
  'music.finish': {
    request: z.strictObject({
      code: z.string().max(2000),
      state: z.string().max(500),
      verifier: z.string().min(1).max(200),
      redirect: z.string().min(1).max(500),
      expectedState: z.string().max(500),
    }),
    response: z.strictObject({
      outcome: z.enum(['connected', 'declined', 'refused']),
      name: z.string().nullable(),
    }),
  },
  /** Remove the account, on both sides. */
  'music.disconnect': {
    request: z.strictObject({}),
    response: z.strictObject({}),
  },
  /** Every owned playlist kept, in Spotify's order. */
  'music.playlists': {
    request: z.strictObject({}),
    response: z.strictObject({ playlists: z.array(PlaylistWire) }),
  },
  /** Desk: tick or untick; a newly ticked playlist is read at once in the background. */
  'music.choose': {
    request: z.strictObject({ id: Id, chosen: z.boolean() }),
    response: z.strictObject({ playlists: z.array(PlaylistWire) }),
  },
  /**
   * Desk: read the list and then the chosen playlists, in the background, one
   * at a time. `once`: only when the list was not read yet this launch (the
   * first time Music or Settings asks).
   */
  'music.read': {
    request: z.strictObject({ once: z.boolean().optional() }),
    response: z.strictObject({ started: z.boolean(), note: z.string().nullable() }),
  },
  /** One playlist's albums in first-song order. */
  'music.shelf': {
    request: z.strictObject({ playlistId: Id }),
    response: z.strictObject({ albums: z.array(ShelfAlbumWire) }),
  },
  /** An album's cover as a `data:` url, kept 30 days on the Mac; null when there is none. */
  'music.cover': {
    request: z.strictObject({ albumUri: Id }),
    response: z.strictObject({ dataUrl: z.string().nullable() }),
  },
  /** Play the playlist from the album's first song on this device's own Spotify. */
  'music.play': {
    request: z.strictObject({ playlistId: Id, albumUri: Id }),
    response: z.strictObject({ result: PlayResultWire, note: z.string().nullable() }),
  },
  /** What Spotify is playing now. */
  'music.now': {
    request: z.strictObject({}),
    response: z.strictObject({ playing: PlayingWire.nullable() }),
  },
  /** The open bible: the chapter's first album, once; null when it has one already. */
  'music.heard': {
    request: z.strictObject({ chapterId: z.string().min(1).max(80), album: AlbumRef }),
    response: z.strictObject({ heard: HeardAlbum.nullable() }),
  },
  /** The open bible: every chapter's album, newest first. */
  'music.heardList': {
    request: z.strictObject({}),
    response: z.strictObject({ heard: z.array(HeardAlbum) }),
  },
  /** Tests only, never in a packaged app: the fake Spotify (null takes it away). */
  'test.music': {
    request: z.strictObject({ spotify: FakeSpotify.nullable() }),
    response: z.strictObject({}),
  },
} as const;

export const musicEvents = {
  /** The account changed: connected, declined, refused, no return, expired, disconnected. */
  'music.changed': z.strictObject({
    connected: z.boolean(),
    name: z.string().nullable(),
    outcome: MusicOutcomeWire,
  }),
  /** The quiet reading line ("reading master (ii)") and the one plain line under the list. */
  'music.reading': ReadingWire,
  /** A playlist's rows or a cover changed (at most one every 400 ms per playlist). */
  'music.shelf': z.strictObject({ playlistId: z.string() }),
  /** The Mac opened Spotify to wake it for a click; the play answers once a device appears. */
  'music.waking': z.strictObject({ playlistId: z.string(), albumUri: z.string() }),
} as const;
