/**
 * A61 (MU-1 to MU-5, MU-10): the pure parts of FlowState's Spotify tie-in
 * (`~/dev/flowstate/src/music/spotify.ts` and `poems.ts`), ported with no
 * network and no DOM so main, the function, the renderer and the unit tests
 * all read the same rules. Every fetch is in `src/main/music/spotify.ts`.
 */

/** FlowState's own Spotify app (Tommy, 2026-11-07). A client id is public by design; PKCE needs no secret. */
export const CLIENT_ID = 'a4ee189148b042dc8bfda38b9aed4cd2';

export const SCOPES = [
  'user-modify-playback-state',
  'user-read-playback-state',
  'user-read-currently-playing',
  'playlist-read-private',
] as const;

export const ACCOUNTS = 'https://accounts.spotify.com';
export const API = 'https://api.spotify.com/v1';

/** The port the Mac's sign-in listens on while one is under way (MU-1). */
export const LOOPBACK_PORT = 8471;
/** The Mac's redirect address, registered once in the dashboard (docs/SPOTIFY.md). */
export const loopbackRedirect = (port: number = LOOPBACK_PORT): string =>
  `http://127.0.0.1:${port}/spotify`;

/** "For the Poems and the Prose; May They Dance Forever". */
export const POEMS_ID = '0T6Gzc2hN81u3vGC5IJZ9a';
export const POEMS_NAME = 'For the Poems and the Prose; May They Dance Forever';

/**
 * The playlists Tommy named (2026-11-08: "master, for the poems and the
 * prose, staging, candidate"), ticked once each the first time a list holds
 * them; an untick after that stays. Ids, not names, so a rename keeps the tick.
 */
export const NAMED_IDS = [
  POEMS_ID,
  '1QDPVDJSXB9bIrfRg0V36q', // master (ii)
  '7p9SkKTAcwlS8y5Gw8mv2w', // staging
  '2oEMtafU1BLHsCFrgJ3S6L', // candidate
] as const;

/** A playlist's link, opened to wake Spotify (MU-5). */
export const playlistUri = (id: string): string => `spotify:playlist:${id}`;

/** The playlist id of a `spotify:playlist:<id>` context, or null. */
export function playlistIdOf(contextUri: string | undefined | null): string | null {
  const prefix = 'spotify:playlist:';
  return contextUri?.startsWith(prefix) ? contextUri.slice(prefix.length) || null : null;
}

export type Tokens = { accessToken: string; refreshToken: string; expiresAt: number };

/** One album of a playlist's shelf: its first song's uri and its place (`firstTrackAt`, the play offset's count). */
export type Album = {
  albumUri: string;
  album: string;
  artist: string;
  order: number;
  firstTrackUri: string;
  firstTrackAt?: number;
  coverUrl: string;
};

/** What Spotify is playing; `contextUri` is the playlist it plays from, when it says. */
export type NowPlaying = {
  albumUri: string;
  album: string;
  artist: string;
  coverUrl: string;
  isPlaying: boolean;
  contextUri?: string;
} | null;

/** A device Spotify knows the account by (Connect): a computer, a phone, a speaker. */
export type Device = {
  id: string;
  name: string;
  type: string;
  isActive: boolean;
  isRestricted: boolean;
};

/** not-found: Spotify had the device but would not start at that song. */
export type PlayResult = 'playing' | 'no-device' | 'not-premium' | 'not-found';

/** A playlist the account owns, as /me/playlists lists it. order is its place in that list. */
export type MyPlaylist = {
  id: string;
  name: string;
  uri: string;
  order: number;
  snapshotId: string;
  total: number;
  coverUrl: string;
};

type Image = { url: string; width: number | null };

type PlaylistTrack = {
  type?: string;
  uri: string;
  album: { uri: string; name: string; images: Image[] };
  artists: { name: string }[];
};

/** Since February 2026 the entry's key is `item`; `track` is the old name, still read. */
export type PlaylistItem = { item?: PlaylistTrack | null; track?: PlaylistTrack | null };

/** A playlist as /me/playlists lists it. February 2026 renamed the count's key from tracks to items. */
export type ListedPlaylist = {
  id: string;
  name: string;
  uri: string;
  snapshot_id: string;
  images?: Image[] | null;
  owner?: { id: string } | null;
  items?: { total: number } | null;
  tracks?: { total: number } | null;
};

export const MY_PLAYLISTS_PATH =
  '/me/playlists?limit=50&fields=next,items(id,name,uri,snapshot_id,images,owner(id),items(total),tracks(total))';

/** A playlist's first page. February 2026: `/tracks` became `/items`, 50 a page at most. */
export const playlistItemsPath = (id: string): string =>
  `/playlists/${id}/items?limit=50&fields=next,items(item(type,uri,album(uri,name,images),artists(name)))`;

/**
 * The playlists the account `mineId` owns, in Spotify's order (every page's
 * items, joined). Another account's playlist is left out but keeps its
 * place in the count; one with no owner field at all is kept. The image is
 * the smallest at 60px or more.
 */
export function parseMyPlaylists(
  items: readonly (ListedPlaylist | null | undefined)[],
  mineId: string,
): MyPlaylist[] {
  const out: MyPlaylist[] = [];
  let order = 0;
  for (const p of items) {
    if (!p?.id) continue;
    const at = order++;
    if (p.owner?.id && p.owner.id !== mineId) continue;
    const images = p.images ?? [];
    const img =
      [...images]
        .sort((a, b) => (a.width ?? 0) - (b.width ?? 0))
        .find((i) => (i.width ?? 300) >= 60) ?? images[0];
    out.push({
      id: p.id,
      name: p.name,
      uri: p.uri || playlistUri(p.id),
      order: at,
      snapshotId: p.snapshot_id ?? '',
      total: (p.items ?? p.tracks)?.total ?? 0,
      coverUrl: img?.url ?? '',
    });
  }
  return out;
}

/**
 * Group a playlist's tracks by album, in the order each album first appears,
 * each keeping its first song's uri and its place in the playlist. Episodes
 * and removed tracks (null) are skipped. The cover is the largest at 300px or
 * less, else the first image.
 */
export function groupAlbums(items: readonly PlaylistItem[]): Album[] {
  const seen = new Map<string, Album>();
  for (const [at, it] of items.entries()) {
    const tr = it?.item ?? it?.track;
    if (!tr || (tr.type && tr.type !== 'track') || !tr.album?.uri || seen.has(tr.album.uri)) {
      continue;
    }
    const images = tr.album.images ?? [];
    const cover =
      [...images]
        .sort((a, b) => (b.width ?? 0) - (a.width ?? 0))
        .find((i) => (i.width ?? 0) <= 300) ?? images[0];
    seen.set(tr.album.uri, {
      albumUri: tr.album.uri,
      album: tr.album.name,
      artist: (tr.artists ?? []).map((a) => a.name).join(', '),
      order: seen.size,
      firstTrackUri: tr.uri,
      firstTrackAt: at,
      coverUrl: cover?.url ?? '',
    });
  }
  return [...seen.values()];
}

/** The play body: the playlist from the album's first song, by its uri, or by its place when given. */
export function playBody(
  playlistUri: string,
  firstTrackUri: string,
  firstTrackAt?: number,
): { context_uri: string; offset?: { uri: string } | { position: number } } {
  if (!firstTrackUri && firstTrackAt === undefined) return { context_uri: playlistUri };
  return {
    context_uri: playlistUri,
    offset: firstTrackAt === undefined ? { uri: firstTrackUri } : { position: firstTrackAt },
  };
}

const asRecord = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : null;

/** `/me/player/currently-playing` read; null when nothing is playing or no album is there. */
export function parseNowPlaying(json: unknown): NowPlaying {
  const j = asRecord(json);
  const item = asRecord(j?.item);
  const album = asRecord(item?.album);
  if (!item || !album || typeof album.uri !== 'string') return null;
  const images = (Array.isArray(album.images) ? album.images : []) as Image[];
  const cover = images.find((i) => (i?.width ?? 0) <= 300) ?? images[0];
  const artists = (Array.isArray(item.artists) ? item.artists : []) as { name?: string }[];
  const context = asRecord(j?.context);
  return {
    albumUri: album.uri,
    album: String(album.name ?? ''),
    artist: artists.map((a) => String(a?.name ?? '')).join(', '),
    coverUrl: cover?.url ?? '',
    isPlaying: !!j?.is_playing,
    ...(typeof context?.uri === 'string' ? { contextUri: context.uri } : {}),
  };
}

/** `/me/player/devices` read: every device with an id. */
export function parseDevices(json: unknown): Device[] {
  const list = asRecord(json)?.devices;
  return ((Array.isArray(list) ? list : []) as Record<string, unknown>[])
    .filter((d) => d?.id)
    .map((d) => ({
      id: String(d.id),
      name: String(d.name ?? ''),
      type: String(d.type ?? ''),
      isActive: !!d.is_active,
      isRestricted: !!d.is_restricted,
    }));
}

/** A name with case, spaces and punctuation removed, so "Tommy's MacBook Pro" meets "Tommys-MacBook-Pro". */
export const plainName = (name: string): string =>
  name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** The Mac's own name for matching: the host name without its `.local` (or any domain) part. */
export const hostKey = (hostName: string): string => plainName(hostName.replace(/\..*$/, ''));

export type DeviceTarget = { kind: 'desk'; hostName: string } | { kind: 'phone' };

/**
 * Where a click plays: this device's own Spotify, never whatever else is
 * active on the account (MU-5). On the desk the Computer named like this Mac,
 * else any Computer, else the active device; on the phone FlowState's rule:
 * the Smartphone, of those the one named an iPhone, of those the active one.
 * A restricted device takes no commands and is never picked.
 */
export function pickDevice(devices: readonly Device[], target: DeviceTarget): Device | undefined {
  const usable = devices.filter((d) => !d.isRestricted);
  if (target.kind === 'phone') {
    const phones = usable.filter((d) => d.type.toLowerCase() === 'smartphone');
    const named = phones.filter((d) => /iphone/i.test(d.name));
    const pool = named.length ? named : phones;
    return pool.find((d) => d.isActive) ?? pool[0];
  }
  const computers = usable.filter((d) => d.type.toLowerCase() === 'computer');
  const me = hostKey(target.hostName);
  const named = me ? computers.filter((d) => plainName(d.name) === me) : [];
  return (
    named.find((d) => d.isActive) ??
    named[0] ??
    computers.find((d) => d.isActive) ??
    computers[0] ??
    usable.find((d) => d.isActive)
  );
}

/** True when a playlist need not be read again: Spotify's snapshot now is the one its shelf was read at. */
export const unchanged = (
  snapshotStored: string,
  snapshotNow: string | undefined,
  hasShelf: boolean,
): boolean => hasShelf && !!snapshotNow && snapshotNow === snapshotStored;
