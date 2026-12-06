import type { Db } from 'mongodb';
import type { Tokens } from '../../shared/domain/music/spotify';

/**
 * A61 (MU-10, ARCH-5 and ARCH-8 as amended): where the music lives. The
 * account, the playlists, the shelves and the albums are app-wide, in the
 * app's own `music_account`, `music_playlists`, `music_shelves` and
 * `music_albums` beside `bibles`, shared by the Mac and the phone. Handlers
 * hold `MusicStore`, never a class, so the ARCH-6 walk sees no bible write.
 */

export const MUSIC_COLLECTIONS = {
  account: 'music_account',
  playlists: 'music_playlists',
  shelves: 'music_shelves',
  albums: 'music_albums',
} as const;

/** The one account document's `_id`. */
export const ACCOUNT_ID = 'account';

/** The signed-in account: its id, its display name, its tokens. */
export interface Account {
  id: string;
  name: string;
  tokens: Tokens;
  /** When it connected (ms). */
  connectedAt: number;
}

/** A playlist the account owns, as kept: chosen or not, and the snapshot its shelf was read at. */
export interface PlaylistRow {
  id: string;
  name: string;
  uri: string;
  order: number;
  chosen: boolean;
  snapshotId: string;
  readAt: string | null;
  coverUrl: string | null;
}

/** An album on one playlist's shelf. */
export interface ShelfRow {
  playlistId: string;
  albumUri: string;
  order: number;
  firstTrackUri: string;
  firstTrackAt: number | null;
}

/** One album however many playlists hold it; where Spotify keeps its cover, never the bytes. */
export interface AlbumRow {
  albumUri: string;
  album: string;
  artist: string;
  coverUrl: string | null;
}

export type ShelfEntry = ShelfRow & AlbumRow;

export interface MusicStore {
  account(): Promise<Account | null>;
  /** Keep the account (the named ticks stay), or remove it with null. */
  saveAccount(account: Account | null): Promise<void>;
  /** Fresh tokens after a refresh, kept only while the account is there: never recreates one removed. */
  saveTokens(tokens: Tokens): Promise<void>;
  /** Every playlist kept, in Spotify's order. */
  playlists(): Promise<PlaylistRow[]>;
  /** Every field written but `chosen`, which only a new row takes: a tick made meanwhile stands. */
  savePlaylists(rows: readonly PlaylistRow[]): Promise<void>;
  /** Remove playlists and their shelves. */
  removePlaylists(ids: readonly string[]): Promise<void>;
  choose(id: string, chosen: boolean): Promise<PlaylistRow | null>;
  /** One playlist's albums, in first-song order. */
  shelf(playlistId: string): Promise<ShelfEntry[]>;
  /** Albums upserted by `albumUri`, the shelf's rows replaced, rows gone deleted. */
  saveShelf(
    playlistId: string,
    rows: readonly ShelfRow[],
    albums: readonly AlbumRow[],
  ): Promise<void>;
  album(albumUri: string): Promise<AlbumRow | null>;
  /** An album heard but on no shelf (what is playing): kept when absent, its cover address filled in. */
  keepAlbum(album: AlbumRow): Promise<void>;
  markRead(playlistId: string, snapshotId: string, readAt: string): Promise<void>;
  /** The named playlists already ticked once (kept on the account document). */
  ticked(): Promise<string[]>;
  tick(ids: readonly string[]): Promise<void>;
}

const byOrder = <T extends { order: number }>(a: T, b: T) => a.order - b.order;

/** For unit tests: the same rules in memory. */
export class MemoryMusicStore implements MusicStore {
  acct: (Account & { ticked: string[] }) | null = null;
  readonly lists = new Map<string, PlaylistRow>();
  readonly shelves = new Map<string, ShelfRow[]>();
  readonly albums = new Map<string, AlbumRow>();

  async account(): Promise<Account | null> {
    if (!this.acct) return null;
    const { ticked: _ticked, ...a } = this.acct;
    return structuredClone(a);
  }
  async saveAccount(account: Account | null): Promise<void> {
    this.acct = account ? { ...structuredClone(account), ticked: this.acct?.ticked ?? [] } : null;
  }
  async saveTokens(tokens: Tokens): Promise<void> {
    if (this.acct) this.acct.tokens = structuredClone(tokens);
  }
  async playlists(): Promise<PlaylistRow[]> {
    return [...this.lists.values()].map((r) => ({ ...r })).sort(byOrder);
  }
  async savePlaylists(rows: readonly PlaylistRow[]): Promise<void> {
    for (const r of rows) {
      const had = this.lists.get(r.id);
      this.lists.set(r.id, { ...r, chosen: had ? had.chosen : r.chosen });
    }
  }
  async removePlaylists(ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      this.lists.delete(id);
      this.shelves.delete(id);
    }
  }
  async choose(id: string, chosen: boolean): Promise<PlaylistRow | null> {
    const row = this.lists.get(id);
    if (!row) return null;
    row.chosen = chosen;
    return { ...row };
  }
  async shelf(playlistId: string): Promise<ShelfEntry[]> {
    return (this.shelves.get(playlistId) ?? []).flatMap((r) => {
      const a = this.albums.get(r.albumUri);
      return a ? [{ ...a, ...r }] : [];
    });
  }
  async saveShelf(
    playlistId: string,
    rows: readonly ShelfRow[],
    albums: readonly AlbumRow[],
  ): Promise<void> {
    for (const a of albums) {
      const had = this.albums.get(a.albumUri);
      this.albums.set(a.albumUri, { ...a, coverUrl: a.coverUrl || had?.coverUrl || null });
    }
    this.shelves.set(playlistId, rows.map((r) => ({ ...r })).sort(byOrder));
  }
  async album(albumUri: string): Promise<AlbumRow | null> {
    const a = this.albums.get(albumUri);
    return a ? { ...a } : null;
  }
  async keepAlbum(album: AlbumRow): Promise<void> {
    const had = this.albums.get(album.albumUri);
    if (!had) this.albums.set(album.albumUri, { ...album });
    else if (!had.coverUrl && album.coverUrl) had.coverUrl = album.coverUrl;
  }
  async markRead(playlistId: string, snapshotId: string, readAt: string): Promise<void> {
    const row = this.lists.get(playlistId);
    if (row) Object.assign(row, { snapshotId, readAt });
  }
  async ticked(): Promise<string[]> {
    return [...(this.acct?.ticked ?? [])];
  }
  async tick(ids: readonly string[]): Promise<void> {
    if (this.acct) this.acct.ticked = [...new Set([...this.acct.ticked, ...ids])];
  }
}

type AccountDoc = Account & { _id: string; ticked?: string[] };
type PlaylistDoc = Omit<PlaylistRow, 'id'> & { _id: string };
type ShelfDoc = ShelfRow & { _id: string };
type AlbumDoc = Omit<AlbumRow, 'albumUri'> & { _id: string };

const shelfId = (playlistId: string, albumUri: string) => `${playlistId}|${albumUri}`;

/** The four collections in the app's own database (`store.db`; no other database is named). */
export class MongoMusicStore implements MusicStore {
  private indexed: Promise<unknown> | null = null;

  constructor(private readonly db: Db) {}

  private get accounts() {
    return this.db.collection<AccountDoc>(MUSIC_COLLECTIONS.account);
  }
  private get lists() {
    return this.db.collection<PlaylistDoc>(MUSIC_COLLECTIONS.playlists);
  }
  private get shelves() {
    return this.db.collection<ShelfDoc>(MUSIC_COLLECTIONS.shelves);
  }
  private get albumRows() {
    return this.db.collection<AlbumDoc>(MUSIC_COLLECTIONS.albums);
  }

  /** The shelves are read by playlist in order. */
  private index(): Promise<unknown> {
    return (this.indexed ??= this.shelves
      .createIndex({ playlistId: 1, order: 1 })
      .catch(() => (this.indexed = null)));
  }

  async account(): Promise<Account | null> {
    const d = await this.accounts.findOne({ _id: ACCOUNT_ID });
    if (!d?.tokens) return null;
    return { id: d.id, name: d.name, tokens: d.tokens, connectedAt: d.connectedAt };
  }

  async saveAccount(account: Account | null): Promise<void> {
    if (!account) {
      await this.accounts.deleteOne({ _id: ACCOUNT_ID });
      return;
    }
    const { id, name, tokens, connectedAt } = account;
    await this.accounts.updateOne(
      { _id: ACCOUNT_ID },
      { $set: { id, name, tokens, connectedAt } },
      { upsert: true },
    );
  }

  async saveTokens(tokens: Tokens): Promise<void> {
    await this.accounts.updateOne({ _id: ACCOUNT_ID }, { $set: { tokens } });
  }

  async playlists(): Promise<PlaylistRow[]> {
    const docs = await this.lists.find({}).sort({ order: 1 }).toArray();
    return docs.map(({ _id, ...r }) => ({ ...r, id: _id }));
  }

  async savePlaylists(rows: readonly PlaylistRow[]): Promise<void> {
    if (!rows.length) return;
    await this.lists.bulkWrite(
      rows.map(({ id, chosen, ...r }) => ({
        updateOne: {
          filter: { _id: id },
          update: { $set: r, $setOnInsert: { chosen } },
          upsert: true,
        },
      })),
    );
  }

  async removePlaylists(ids: readonly string[]): Promise<void> {
    if (!ids.length) return;
    await this.lists.deleteMany({ _id: { $in: [...ids] } });
    await this.shelves.deleteMany({ playlistId: { $in: [...ids] } });
  }

  async choose(id: string, chosen: boolean): Promise<PlaylistRow | null> {
    const d = await this.lists.findOneAndUpdate(
      { _id: id },
      { $set: { chosen } },
      { returnDocument: 'after' },
    );
    if (!d) return null;
    const { _id, ...r } = d;
    return { ...r, id: _id };
  }

  async shelf(playlistId: string): Promise<ShelfEntry[]> {
    await this.index();
    const rows = await this.shelves.find({ playlistId }).sort({ order: 1 }).toArray();
    const albums = new Map(
      (await this.albumRows.find({ _id: { $in: rows.map((r) => r.albumUri) } }).toArray()).map(
        (a) => [a._id, a],
      ),
    );
    return rows.flatMap(({ _id: _shelf, ...r }) => {
      const a = albums.get(r.albumUri);
      return a ? [{ album: a.album, artist: a.artist, coverUrl: a.coverUrl ?? null, ...r }] : [];
    });
  }

  async saveShelf(
    playlistId: string,
    rows: readonly ShelfRow[],
    albums: readonly AlbumRow[],
  ): Promise<void> {
    await this.index();
    if (albums.length) {
      await this.albumRows.bulkWrite(
        albums.map((a) => ({
          updateOne: {
            filter: { _id: a.albumUri },
            update: a.coverUrl
              ? { $set: { album: a.album, artist: a.artist, coverUrl: a.coverUrl } }
              : { $set: { album: a.album, artist: a.artist }, $setOnInsert: { coverUrl: null } },
            upsert: true,
          },
        })),
      );
    }
    if (rows.length) {
      await this.shelves.bulkWrite(
        rows.map((r) => {
          const _id = shelfId(playlistId, r.albumUri);
          return {
            replaceOne: {
              filter: { _id },
              replacement: { _id, ...r, playlistId },
              upsert: true,
            },
          };
        }),
      );
    }
    await this.shelves.deleteMany({
      playlistId,
      albumUri: { $nin: rows.map((r) => r.albumUri) },
    });
  }

  async album(albumUri: string): Promise<AlbumRow | null> {
    const a = await this.albumRows.findOne({ _id: albumUri });
    return a ? { albumUri, album: a.album, artist: a.artist, coverUrl: a.coverUrl ?? null } : null;
  }

  async keepAlbum(album: AlbumRow): Promise<void> {
    await this.albumRows.updateOne(
      { _id: album.albumUri },
      { $setOnInsert: { album: album.album, artist: album.artist, coverUrl: album.coverUrl } },
      { upsert: true },
    );
    if (album.coverUrl) {
      await this.albumRows.updateOne(
        { _id: album.albumUri, coverUrl: null },
        { $set: { coverUrl: album.coverUrl } },
      );
    }
  }

  async markRead(playlistId: string, snapshotId: string, readAt: string): Promise<void> {
    await this.lists.updateOne({ _id: playlistId }, { $set: { snapshotId, readAt } });
  }

  async ticked(): Promise<string[]> {
    const d = await this.accounts.findOne({ _id: ACCOUNT_ID }, { projection: { ticked: 1 } });
    return d?.ticked ?? [];
  }

  async tick(ids: readonly string[]): Promise<void> {
    if (!ids.length) return;
    await this.accounts.updateOne(
      { _id: ACCOUNT_ID },
      { $addToSet: { ticked: { $each: [...ids] } } },
    );
  }
}

/** The music store over the app's own database. Handlers hold the interface this returns. */
export function musicStoreFor(db: Db): MusicStore {
  return new MongoMusicStore(db);
}
