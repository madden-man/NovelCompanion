import type { BibleHandle } from '../bibles';
import type { Migration } from './types';

/**
 * A61 (schema version 20, PH-20, MU-7): the `meta` document `music`, the
 * first album each chapter heard (`src/shared/musicMeta.ts`). It is written
 * by the first `music.heard`, so the migration writes nothing; it exists so a
 * side that lags sees a version mismatch instead of a document it cannot
 * read. Running it again changes nothing.
 */
export const music: Migration = {
  version: 20,
  name: 'music: each chapter remembers the first album it heard',
  async up(_bible: BibleHandle) {
    // Nothing to write: the document appears with the first album heard.
  },
};
