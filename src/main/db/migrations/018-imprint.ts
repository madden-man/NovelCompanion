import type { BibleHandle } from '../bibles';
import type { Migration } from './types';

/**
 * A59 (schema version 18, PH-20, DS-3): the bible's settings gain `imprint`
 * and `plainNames`. A bible without them reads Family saga and the imprint
 * names (`bibleSettings` fills the defaults), so the migration writes
 * nothing; it exists so a side that lags sees a version mismatch instead of
 * a settings document it cannot read. Running it again changes nothing.
 */
export const imprint: Migration = {
  version: 18,
  name: 'imprint: the bible settings gain the imprint and plain names',
  async up(_bible: BibleHandle) {
    // Nothing to write: the settings take the defaults until the writer picks one.
  },
};
