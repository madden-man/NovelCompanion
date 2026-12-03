import type { BibleHandle } from '../bibles';
import type { Migration } from './types';

/**
 * A60 (schema version 19, PH-20, EX-2): the `meta` document `sittings`, the
 * counts of the bible's last sitting (`src/shared/sittings.ts`). It is
 * written by the first `sitting.note`, so the migration writes nothing; it
 * exists so a side that lags sees a version mismatch instead of a document
 * it cannot read. Running it again changes nothing.
 */
export const sittings: Migration = {
  version: 19,
  name: 'sittings: the bible keeps the counts of its last sitting',
  async up(_bible: BibleHandle) {
    // Nothing to write: the document appears with the first sitting noted.
  },
};
