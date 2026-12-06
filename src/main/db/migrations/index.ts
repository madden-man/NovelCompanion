import { initial } from './001-initial';
import { allEntities } from './002-all-entities';
import { eraDefaults } from './003-era-defaults';
import { beatArcOrders } from './004-beat-arc-orders';
import { themeAppearances } from './005-theme-appearances';
import { importSources } from './006-import-sources';
import { conversations } from './007-conversations';
import { findingKeys } from './008-finding-keys';
import { simplifiedModel } from './009-simplified-model';
import { markdownText } from './010-markdown-text';
import { vocabulary } from './011-vocabulary';
import { momentKinds } from './012-moment-kinds';
import { cuts } from './013-cuts';
import { partOrder } from './014-part-order';
import { notebookPages } from './015-notebook-pages';
import { revCounter } from './016-rev';
import { phoneWaits } from './017-phone-waits';
import { imprint } from './018-imprint';
import { sittings } from './019-sittings';
import { music } from './020-music';
import type { Migration } from './types';

export type { Migration } from './types';

/** Every migration, in order. Add new ones at the end with the next version number. */
export const migrations: readonly Migration[] = [
  initial,
  allEntities,
  eraDefaults,
  beatArcOrders,
  themeAppearances,
  importSources,
  conversations,
  findingKeys,
  simplifiedModel,
  markdownText,
  vocabulary,
  momentKinds,
  cuts,
  partOrder,
  notebookPages,
  revCounter,
  phoneWaits,
  imprint,
  sittings,
  music,
];

export const LATEST_SCHEMA_VERSION = migrations.length;
