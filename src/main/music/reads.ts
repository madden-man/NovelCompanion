import { NAMED_IDS, groupAlbums, unchanged } from '../../shared/domain/music/spotify';
import type { MyPlaylist } from '../../shared/domain/music/spotify';
import {
  NOT_CONNECTED_LINE,
  READING_YOUR_PLAYLISTS,
  THE_PLAYLISTS,
  YOUR_PLAYLISTS,
  handOverLine,
  pauseLine,
  readingLine,
} from '../../shared/domain/music/lines';
import { NotConnected, withTokens } from './connect';
import type { Broadcast } from './connect';
import type { Covers } from './covers';
import { ApiError, OfflineError, TokenError } from './spotify';
import type { Spotify } from './spotify';
import type { MusicStore, PlaylistRow } from './store';

/**
 * A61 (MU-2, MU-3, D5): reading the playlists on the Mac, with FlowState's
 * guards for big playlists (`src/music/covers.ts`, `src/ui/music/state.ts`):
 * a playlist is read again only when its snapshot moved; playlists are read
 * one after another, never in parallel; a 429 stops the read there, holds
 * every read until its pause has passed and nothing asks again by itself; a
 * playlist refused for another reason is one line and the next is read. The
 * quiet line and the one plain line go out through `music.reading`, a shelf's
 * rows and covers through `music.shelf`.
 */

/** How often a shelf is told again while covers arrive (FlowState's `SHELF_EVERY_MS`). */
export const SHELF_EVERY_MS = 400;

/** A refusal that must stop every read after it: a pause (429), no connection, or no session. */
export const stopsReads = (e: unknown): boolean =>
  (e instanceof ApiError && e.status === 429) ||
  e instanceof OfflineError ||
  e instanceof NotConnected ||
  (e instanceof TokenError && e.code === 'invalid_grant');

export interface ReaderDeps {
  store: () => Promise<MusicStore>;
  spotify: Spotify;
  broadcast: Broadcast;
  covers: Covers;
  now?: () => number;
}

export class MusicReader {
  /** Each playlist's snapshot as /me/playlists last gave it this launch: an unchanged one is not read again. */
  private latest = new Map<string, string>();
  private listed = false;
  private running = false;
  private pauseUntil = 0;
  private chain: Promise<unknown> = Promise.resolve();
  private line: string | null = null;
  private note: string | null = null;
  private shown = new Map<string, { at: number; timer: ReturnType<typeof setTimeout> | null }>();

  constructor(private readonly deps: ReaderDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  /** The quiet line and the one plain line, as last said. */
  get reading(): { line: string | null; note: string | null } {
    return { line: this.line, note: this.note };
  }

  /** test.music: a fresh launch (no pause, no chain, nothing listed). */
  reset(): void {
    this.latest = new Map();
    this.listed = false;
    this.running = false;
    this.pauseUntil = 0;
    this.chain = Promise.resolve();
    this.line = null;
    this.note = null;
    for (const s of this.shown.values()) if (s.timer) clearTimeout(s.timer);
    this.shown.clear();
  }

  /** Resolves once every read asked for so far has ended (tests). */
  async idle(): Promise<void> {
    let seen: Promise<unknown> | null = null;
    while (seen !== this.chain) {
      seen = this.chain;
      await seen;
    }
  }

  private say(line: string | null, note: string | null): void {
    if (line === this.line && note === this.note) return;
    this.line = line;
    this.note = note;
    this.deps.broadcast('music.reading', { line, note });
  }
  private setLine(line: string | null): void {
    this.say(line, this.note);
  }
  private setNote(note: string | null): void {
    this.say(this.line, note);
  }

  /** Nothing in parallel: each read waits for the one before. */
  private inTurn(fn: () => Promise<void>): Promise<void> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** True while a pause holds; the line says how long is left. */
  private paused(): boolean {
    const left = this.pauseUntil - this.now();
    if (left <= 0) return false;
    this.setNote(pauseLine(left / 1000));
    return true;
  }

  /** What went wrong, in one plain line. A pause also holds every read until it has passed. */
  private refused(e: unknown, what: string): void {
    if (e instanceof ApiError && e.status === 429) {
      this.pauseUntil = this.now() + (e.retryAfter ?? 60) * 1000;
      this.setNote(pauseLine(e.retryAfter));
    } else if (e instanceof OfflineError) this.setNote(e.message);
    else if (e instanceof NotConnected) this.setNote(NOT_CONNECTED_LINE);
    // Settings already says the session ended (`music.changed`, expired).
    else if (e instanceof TokenError && e.code === 'invalid_grant') this.setNote(null);
    else this.setNote(handOverLine(what));
  }

  /** A shelf's rows or a cover changed: told at most every 400 ms per playlist, the last always told. */
  shelfChanged(playlistId: string): void {
    const s = this.shown.get(playlistId) ?? { at: -Infinity, timer: null };
    this.shown.set(playlistId, s);
    const since = this.now() - s.at;
    if (since >= SHELF_EVERY_MS) {
      s.at = this.now();
      this.deps.broadcast('music.shelf', { playlistId });
      return;
    }
    if (s.timer) return;
    s.timer = setTimeout(() => {
      s.timer = null;
      s.at = this.now();
      this.deps.broadcast('music.shelf', { playlistId });
    }, SHELF_EVERY_MS - since);
    s.timer.unref?.();
  }

  /**
   * Read again: /me/playlists, then every chosen playlist, in the background.
   * `started: false` while a read runs, or with the pause line while a pause
   * holds; with `once`, also when the list was read already this launch.
   */
  read(opts: { once?: boolean } = {}): { started: boolean; note: string | null } {
    if (opts.once && this.listed) return { started: false, note: null };
    if (this.running) return { started: false, note: null };
    if (this.paused()) return { started: false, note: this.note };
    this.running = true;
    this.setNote(null);
    void this.inTurn(async () => {
      try {
        const store = await this.deps.store();
        if (await this.listMine(store)) await this.readChosen(store);
      } catch (e) {
        this.refused(e, THE_PLAYLISTS);
      } finally {
        this.running = false;
        this.setLine(null);
      }
    });
    return { started: true, note: null };
  }

  /** A tick: `chosen` is written, and a newly ticked playlist is read at once. Unticking keeps its covers. */
  async choose(id: string, chosen: boolean): Promise<PlaylistRow[]> {
    const store = await this.deps.store();
    const row = await store.choose(id, chosen);
    const rows = await store.playlists();
    if (!chosen || !row || this.paused()) return rows;
    this.setNote(null);
    void this.inTurn(async () => {
      try {
        await this.readOne(store, row, this.latest.get(row.id));
      } catch (e) {
        this.refused(e, row.name);
      } finally {
        this.setLine(null);
      }
    });
    return rows;
  }

  /** /me/playlists only; false when it was refused (the line says why). */
  private async listMine(store: MusicStore): Promise<boolean> {
    this.setLine(READING_YOUR_PLAYLISTS);
    try {
      const list = await this.readMine(store);
      this.latest = new Map(list.map((p) => [p.id, p.snapshotId]));
      // Only a list that came back counts: a failed first read is tried again at the next `once`.
      this.listed = true;
      return true;
    } catch (e) {
      this.refused(e, YOUR_PLAYLISTS);
      return false;
    }
  }

  /**
   * /me/playlists read and kept: every owned playlist in Spotify's order; a
   * ticked one keeps its tick and its last-read snapshot. A named playlist is
   * ticked the first time a list holds it, once; an untick after that is
   * kept. A playlist gone from the list leaves it unless it is ticked.
   */
  async readMine(store: MusicStore): Promise<MyPlaylist[]> {
    const ctx = { store, spotify: this.deps.spotify, broadcast: this.deps.broadcast };
    const list = await withTokens(ctx, (t) => this.deps.spotify.readMyPlaylists(t));
    const before = new Map((await store.playlists()).map((r) => [r.id, r]));
    const ticked = new Set(await store.ticked());
    const named = new Set<string>(NAMED_IDS.filter((id) => !ticked.has(id)));
    const rows: PlaylistRow[] = list.map((p) => {
      const had = before.get(p.id);
      return {
        id: p.id,
        name: p.name,
        uri: p.uri,
        order: p.order,
        chosen: (had?.chosen ?? false) || named.has(p.id),
        snapshotId: had?.snapshotId ?? '',
        readAt: had?.readAt ?? null,
        coverUrl: p.coverUrl || null,
      };
    });
    const nowTicked = rows.filter((r) => named.has(r.id)).map((r) => r.id);
    const listed = new Set(list.map((p) => p.id));
    const gone = [...before.values()].filter((r) => !listed.has(r.id) && !r.chosen);
    // `chosen` is written only on a new row, so a tick made while the list was read stands.
    await store.savePlaylists(rows);
    for (const id of nowTicked) await store.choose(id, true);
    if (nowTicked.length) await store.tick(nowTicked);
    await store.removePlaylists(gone.map((g) => g.id));
    return list;
  }

  /** The chosen playlists, one after another. A refused one is a line and the next is read; a stop throws. */
  private async readChosen(store: MusicStore): Promise<void> {
    const failed: { name: string; error: unknown }[] = [];
    for (const p of (await store.playlists()).filter((r) => r.chosen)) {
      try {
        await this.readOne(store, p, this.latest.get(p.id));
      } catch (e) {
        if (stopsReads(e)) throw e;
        failed.push({ name: p.name, error: e });
      }
    }
    const first = failed[0];
    if (first) this.refused(first.error, first.name);
  }

  /** One playlist: read in full when its snapshot moved or it was never read; else only its first covers. */
  async readOne(
    store: MusicStore,
    p: PlaylistRow,
    snapshotNow: string | undefined,
  ): Promise<'read' | 'skipped'> {
    const changed = () => this.shelfChanged(p.id);
    const rows = await store.shelf(p.id);
    // A shelf with no song places (firstTrackAt), the play's fallback, is read once more.
    const has = rows.length > 0 && rows.every((r) => r.firstTrackAt !== null);
    if (unchanged(p.snapshotId, snapshotNow, has)) {
      await this.deps.covers.fillFirstCovers(store, p.id, changed).catch(() => undefined);
      return 'skipped';
    }
    this.setLine(readingLine(p.name));
    const ctx = { store, spotify: this.deps.spotify, broadcast: this.deps.broadcast };
    const items = await withTokens(ctx, (t) => this.deps.spotify.readPlaylistItems(t, p.id));
    const albums = groupAlbums(items);
    await store.saveShelf(
      p.id,
      albums.map((a) => ({
        playlistId: p.id,
        albumUri: a.albumUri,
        order: a.order,
        firstTrackUri: a.firstTrackUri,
        firstTrackAt: a.firstTrackAt ?? null,
      })),
      albums.map((a) => ({
        albumUri: a.albumUri,
        album: a.album,
        artist: a.artist,
        coverUrl: a.coverUrl || null,
      })),
    );
    changed();
    await this.deps.covers.fillFirstCovers(store, p.id, changed).catch(() => undefined);
    await store.markRead(p.id, snapshotNow ?? p.snapshotId, new Date(this.now()).toISOString());
    changed();
    return 'read';
  }
}
