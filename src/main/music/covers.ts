import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { MusicStore } from './store';

/**
 * A61 (MU-3, D6): one cover per album, kept as FlowState keeps it
 * (`src/music/covers.ts`): fetched once and kept 30 days, the old one
 * answering until the fresh one lands, a failed fetch keeping the old. On
 * the Mac a cover is a file under `<userData>/covers/`, its time the file's
 * own; on a host with no disk (the function) a cover is fetched and answered,
 * nothing kept. Never more than four fetches at once.
 */

/** How long a kept cover stands before it is fetched again. */
export const COVER_MAX_AGE = 30 * 24 * 60 * 60 * 1000;
/** How many covers are fetched at once. */
export const COVERS_AT_ONCE = 4;
/** How many covers a read fetches straight away: the strip of six and the grid's first screen. */
export const COVERS_FIRST = 15;

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};
const TYPES: Record<string, string> = Object.fromEntries(
  Object.entries(EXTENSIONS).map(([type, ext]) => [ext, type]),
);

/** True when a cover kept at `keptAt` (ms) is within the month. */
export const isFresh = (keptAt: number | null, now: number): boolean =>
  keptAt !== null && now - keptAt < COVER_MAX_AGE;

export interface CoverDeps {
  /** `<userData>/covers`, or null on a host with no disk. */
  dir: string | null;
  fetchCover: (url: string) => Promise<{ bytes: Uint8Array; type: string }>;
  now?: () => number;
}

interface Kept {
  bytes: Uint8Array;
  type: string;
  at: number;
}

const dataUrl = (k: { bytes: Uint8Array; type: string }) =>
  `data:${k.type};base64,${Buffer.from(k.bytes).toString('base64')}`;

export class Covers {
  private running = 0;
  private waiting: (() => void)[] = [];
  private asking = new Map<string, Promise<string | null>>();

  constructor(private readonly deps: CoverDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  /** Forget the queue (test.music resets it); a fetch in flight finishes on its own. */
  reset(): void {
    this.running = 0;
    for (const go of this.waiting.splice(0)) go();
    this.asking.clear();
  }

  /** How many fetches are in flight now. */
  get inFlight(): number {
    return this.running;
  }

  private base(albumUri: string): string | null {
    return this.deps.dir
      ? join(this.deps.dir, createHash('sha1').update(albumUri).digest('hex'))
      : null;
  }

  /** The kept cover of an album with its time, or null. */
  private async kept(albumUri: string): Promise<Kept | null> {
    const base = this.base(albumUri);
    if (!base) return null;
    for (const ext of Object.keys(TYPES)) {
      const file = `${base}.${ext}`;
      try {
        const s = await stat(file);
        return { bytes: await readFile(file), type: TYPES[ext] ?? 'image/jpeg', at: s.mtimeMs };
      } catch {
        // Not this one.
      }
    }
    return null;
  }

  /** True when a fresh cover is kept on this host (the shelf's `hasCover`). */
  async hasFresh(albumUri: string): Promise<boolean> {
    const base = this.base(albumUri);
    if (!base) return false;
    for (const ext of Object.keys(TYPES)) {
      try {
        const s = await stat(`${base}.${ext}`);
        return isFresh(s.mtimeMs, this.now());
      } catch {
        // Not this one.
      }
    }
    return false;
  }

  private async keep(albumUri: string, got: { bytes: Uint8Array; type: string }): Promise<void> {
    const base = this.base(albumUri);
    if (!base || !this.deps.dir) return;
    const ext = EXTENSIONS[got.type] ?? 'jpg';
    await mkdir(this.deps.dir, { recursive: true });
    for (const other of Object.keys(TYPES)) {
      if (other !== ext) await rm(`${base}.${other}`, { force: true });
    }
    await writeFile(`${base}.${ext}`, got.bytes);
  }

  /** One fetch, waiting its turn so no more than four run at once. */
  private async turn<T>(fn: () => Promise<T>): Promise<T> {
    while (this.running >= COVERS_AT_ONCE) await new Promise<void>((r) => this.waiting.push(r));
    this.running++;
    try {
      return await fn();
    } finally {
      this.running = Math.max(0, this.running - 1);
      this.waiting.shift()?.();
    }
  }

  /**
   * An album's cover as a `data:` url: the kept one while fresh; else fetched,
   * kept and answered; else the old one; null when there is none at all.
   * `fetched` is told when a new cover landed.
   */
  coverDataUrl(store: MusicStore, albumUri: string, fetched?: () => void): Promise<string | null> {
    const had = this.asking.get(albumUri);
    if (had) return had;
    const p = (async () => {
      const kept = await this.kept(albumUri);
      if (kept && isFresh(kept.at, this.now())) return dataUrl(kept);
      const row = await store.album(albumUri);
      if (!row?.coverUrl) return kept ? dataUrl(kept) : null;
      const url = row.coverUrl;
      const got = await this.turn(() => this.deps.fetchCover(url)).catch(() => null);
      if (!got) return kept ? dataUrl(kept) : null;
      await this.keep(albumUri, got).catch(() => undefined);
      fetched?.();
      return dataUrl(got);
    })().finally(() => this.asking.delete(albumUri));
    this.asking.set(albumUri, p);
    return p;
  }

  /** After a read: the first fifteen covers still missing or past the month, four at a time (Mac only). */
  async fillFirstCovers(
    store: MusicStore,
    playlistId: string,
    fetched?: () => void,
  ): Promise<void> {
    if (!this.deps.dir) return;
    const rows = (await store.shelf(playlistId)).slice(0, COVERS_FIRST);
    await Promise.all(
      rows.map(async (r) => {
        if (!r.coverUrl || (await this.hasFresh(r.albumUri))) return;
        await this.coverDataUrl(store, r.albumUri, fetched).catch(() => null);
      }),
    );
  }
}
