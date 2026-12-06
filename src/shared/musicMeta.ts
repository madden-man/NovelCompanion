import { z } from 'zod';

/**
 * A61 (MU-7, schema version 20): the bible's `meta` document `music` keeps
 * the first album each chapter heard while it was being written, once per
 * chapter, never changed. Written through `music.heard` (a write channel),
 * read through `music.heardList`.
 */

/** The `meta` document that holds the albums heard. */
export const MUSIC_META_ID = 'music';

/** One chapter's album: the album and artist as Spotify named them, and when it was first heard (ISO). */
export const HeardAlbum = z.strictObject({
  chapterId: z.string().min(1).max(80),
  albumUri: z.string().min(1).max(200),
  album: z.string().max(500),
  artist: z.string().max(500),
  at: z.iso.datetime(),
});
export type HeardAlbum = z.infer<typeof HeardAlbum>;

/** The stored shape (schema version 20). */
export const MusicDoc = z.strictObject({
  _id: z.literal(MUSIC_META_ID),
  heard: z.array(HeardAlbum),
});
export type MusicDoc = z.infer<typeof MusicDoc>;

/** The albums a stored document holds, as stored; none when there is no document or it cannot be read. */
export function readHeard(doc: unknown): HeardAlbum[] {
  const r = MusicDoc.safeParse(doc);
  return r.success ? r.data.heard : [];
}
