import { z } from 'zod';

/**
 * A60 (EX-2, schema version 19): the bible's `meta` document `sittings`
 * keeps the counts of the last sitting, so the desk can say at the next
 * open what it changed. Written through `sitting.note` (a desk channel, at
 * most every two seconds while a bible is open), read through `sitting.last`.
 */

/** The `meta` document that holds the last sitting. */
export const SITTINGS_META_ID = 'sittings';

/** One sitting: when it began and ended (ISO times) and its counts (`sittingCounts`). */
export const Sitting = z.strictObject({
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime(),
  counts: z.record(z.string().min(1).max(80), z.int().min(0)),
});
export type Sitting = z.infer<typeof Sitting>;

/** The stored shape (schema version 19). */
export const SittingsDoc = z.strictObject({
  _id: z.literal(SITTINGS_META_ID),
  last: Sitting,
});
export type SittingsDoc = z.infer<typeof SittingsDoc>;

/** The last sitting a stored document holds; null when there is none or it cannot be read. */
export function readLastSitting(doc: unknown): Sitting | null {
  const r = SittingsDoc.safeParse(doc);
  return r.success ? r.data.last : null;
}
