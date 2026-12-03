import { z } from 'zod';
import { Sitting } from './sittings';

/**
 * A60 (EX-2): the sitting's counts. `sitting.note` writes the bible's `meta`
 * document `sittings` (a desk channel: the phone keeps its own undo);
 * `sitting.last` reads it (a phone channel, read only).
 */
export const sittingContract = {
  /** Keep this sitting's counts as the bible's last sitting; a second note replaces the first. */
  'sitting.note': {
    request: Sitting,
    response: z.strictObject({}),
  },
  /** The last sitting kept, or null. */
  'sitting.last': {
    request: z.strictObject({}),
    response: z.strictObject({ last: Sitting.nullable() }),
  },
} as const;
