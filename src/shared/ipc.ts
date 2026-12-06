import { z } from 'zod';
import { BibleName, BibleSlug } from './bible';
import { IMPRINTS } from './imprints';
import {
  BibleSettings,
  BibleSettingsPatch,
  ENTRY_COLLECTIONS,
  HexColor,
  ListIdParam,
  Proposal,
  entrySchemas,
  manifests,
} from './schema';
import { StoryTimeValue } from './storyTime';
import { sessionContract } from './ipcSession';
import { claudeContract, claudeEvents } from './claude';
import { SnapshotManifest } from './domain/snapshots';
import { continuityContract } from './ipcContinuity';
import { appContract, appEvents } from './ipcApp';
import { wordsContract } from './ipcWords';
import { sittingContract } from './ipcSitting';
import { musicContract, musicEvents } from './ipcMusic';
import { notebookContract } from './ipcNotebook';
import { captureContract } from './ipcCapture';
import type { EntryCollection } from './schema';
// a47-guard
import { guardContract } from './ipcGuard';
import { pwaContract } from './ipcPwa';

const BibleSummary = z.strictObject({ id: z.string().min(1), name: z.string().min(1) });
/** A60 (EX-10): a bible on the shelf wears its own imprint. */
const BibleShelfItem = BibleSummary.extend({ imprint: z.enum(IMPRINTS) });

export const CollectionName = z.enum(ENTRY_COLLECTIONS as [EntryCollection, ...EntryCollection[]]);

const EntryId = z.string().min(1).max(64);

/** An entry as it travels to the renderer. Main has already validated it with its schema. */
export const WireEntry = z.looseObject({ _id: z.string().min(1), modifiedAt: z.string() });
export type WireEntry = z.output<typeof WireEntry>;

export const WireWarning = z.strictObject({
  path: z.string(),
  code: z.string(),
  message: z.string(),
});

const WithWarnings = z.strictObject({ entry: WireEntry, warnings: z.array(WireWarning) });

const SYSTEM_FIELDS = ['createdAt', 'modifiedAt', 'deletedAt'];

/** Derived fields (read from other entries) take a list of IDs and are not part of the stored schema. */
const derivedNames = (c: EntryCollection) =>
  manifests[c].filter((s) => s.derived).map((s) => s.name);
const DerivedIds = z.array(z.string().min(1));
const PLACEHOLDER_TIME = '2000-01-01T00:00:00.000Z';

/** Check a whole new entry against its collection's schema, as the write path will. */
function checkNewEntry(
  v: { collection: EntryCollection; data: Record<string, unknown> },
  ctx: z.RefinementCtx,
): void {
  for (const k of SYSTEM_FIELDS) {
    if (k in v.data)
      ctx.addIssue({ code: 'custom', path: ['data', k], message: `${k} is set by the app` });
  }
  const derived = derivedNames(v.collection);
  const stored = Object.fromEntries(Object.entries(v.data).filter(([k]) => !derived.includes(k)));
  for (const k of derived) {
    if (k in v.data && !DerivedIds.safeParse(v.data[k]).success) {
      ctx.addIssue({ code: 'custom', path: ['data', k], message: `${k} must be a list of IDs` });
    }
  }
  const r = entrySchemas[v.collection].safeParse({
    ...stored,
    _id: typeof v.data._id === 'string' ? v.data._id : 'NEW',
    createdAt: PLACEHOLDER_TIME,
    modifiedAt: PLACEHOLDER_TIME,
  });
  if (!r.success) {
    for (const issue of r.error.issues) {
      ctx.addIssue({
        code: 'custom',
        path: ['data', ...issue.path.map(String)],
        message: issue.message,
      });
    }
  }
}

/** Check each field of a patch against its collection's schema. */
function checkPatch(
  v: { collection: EntryCollection; patch: Record<string, unknown> },
  ctx: z.RefinementCtx,
): void {
  const shape = (entrySchemas[v.collection] as unknown as { shape: Record<string, z.ZodType> })
    .shape;
  for (const [k, value] of Object.entries(v.patch)) {
    if (k === '_id' || SYSTEM_FIELDS.includes(k)) {
      ctx.addIssue({ code: 'custom', path: ['patch', k], message: `${k} is set by the app` });
      continue;
    }
    const field = derivedNames(v.collection).includes(k) ? DerivedIds : shape[k];
    if (!field) {
      ctx.addIssue({
        code: 'custom',
        path: ['patch', k],
        message: `${v.collection} has no field ${k}`,
      });
      continue;
    }
    const r = field.safeParse(value);
    if (!r.success) {
      for (const issue of r.error.issues) {
        ctx.addIssue({
          code: 'custom',
          path: ['patch', k, ...issue.path.map(String)],
          message: issue.message,
        });
      }
    }
  }
}

const EntryRef = z.strictObject({ collection: CollectionName, id: EntryId });
/** A58 (PH-11): an undo or redo step writes only while the entry still has the `modifiedAt` it read. */
const Expect = { expectModifiedAt: z.string().min(1).optional() };

const ItemExtra = z.record(z.string(), z.union([z.string(), z.number()]));

export const WireListItem = z.strictObject({
  id: z.string(),
  label: z.string(),
  parentId: z.string().nullable(),
  /** A47 (IP-8): the item's colour as a hex, or null. */
  color: z.string().nullable().default(null),
  /** A47 (IP-8): extra values, such as an age group's `from` and `to`. */
  extra: ItemExtra.default({}),
  usage: z.int().min(0),
  detail: z.string().optional(),
});

export const WireList = z.strictObject({
  _id: ListIdParam,
  label: z.string(),
  derived: z.boolean(),
  fixedItems: z.boolean(),
  items: z.array(WireListItem),
});
export type WireList = z.output<typeof WireList>;

/** A list item as a write returns it (A47: with its colour and extra values). */
const WireItem = z.strictObject({
  id: z.string(),
  label: z.string(),
  parentId: z.string().nullable(),
  color: z.string().nullable().default(null),
  extra: ItemExtra.default({}),
});

/** IP-12: one default era a new bible copies. */
const EraDefaultRow = z.strictObject({
  name: z.string().trim().min(1, 'A default era needs a name.').max(200),
  startYear: z.int(),
  endYear: z.int(),
});

/** A proposal with what it would change against the entry as it is now. */
const ProposalView = z.strictObject({
  proposal: Proposal,
  targetTitle: z.string().nullable(),
  changes: z.array(z.strictObject({ path: z.string(), before: z.unknown(), after: z.unknown() })),
  conflict: z.boolean(),
});
export type ProposalView = z.output<typeof ProposalView>;

const StoryDateWire = z.union([
  z.strictObject({
    year: z.number(),
    month: z.number().optional(),
    day: z.number().optional(),
  }),
  z.strictObject({ unknown: z.literal(true) }),
]);

const TreePersonWire = z.strictObject({
  id: z.string(),
  name: z.string(),
  chinese: z.string(),
  birth: StoryDateWire.nullable(),
  death: StoryDateWire.nullable(),
  familyIds: z.array(z.string()),
  createdAt: z.string(),
});

const TreeUnionWire = z.strictObject({
  id: z.string(),
  a: z.string(),
  b: z.string(),
  type: z.string(),
  startYear: z.number().nullable(),
  endYear: z.number().nullable(),
  endReason: z.string(),
  createdAt: z.string(),
});

const TreeLinkWire = z.strictObject({
  id: z.string(),
  parentId: z.string(),
  childId: z.string(),
  type: z.string(),
  startYear: z.number().nullable(),
  createdAt: z.string(),
});

const TreePositions = z
  .record(
    z.string().min(1).max(64),
    z.strictObject({ x: z.number(), y: z.number(), loose: z.boolean().optional() }),
  )
  .refine((r) => Object.keys(r).length <= 20_000, 'Too many positions');

const TreeWarningWire = z.strictObject({
  code: z.enum([
    'parent-age',
    'born-after-parent-death',
    'overlapping-unions',
    'born-before-union',
  ]),
  message: z.string(),
  personIds: z.array(z.string()),
  entryIds: z.array(z.string()),
});

const LifeStateWire = z.union([
  z.strictObject({ state: z.literal('alive'), age: z.number(), dyingThisYear: z.boolean() }),
  z.strictObject({ state: z.literal('dead'), deathYear: z.number() }),
  z.strictObject({ state: z.literal('unborn'), birthYear: z.number() }),
  z.strictObject({ state: z.literal('unknown') }),
]);

const PositionWire = z.strictObject({
  year: z.number().nullable(),
  source: z.enum(['storyTime', 'lastWritten', 'none']),
  chapterId: z.string().nullable(),
});

const StoryTimeResponse = z.strictObject({
  time: StoryTimeValue.nullable(),
  position: PositionWire,
});

const CharacterPageWire = z.strictObject({
  id: z.string(),
  name: z.string(),
  names: z.strictObject({
    full: z.string(),
    chinese: z.string(),
  }),
  families: z.array(z.strictObject({ id: z.string(), name: z.string(), color: z.string() })),
  years: z.string(),
  birthKnown: z.boolean(),
  current: z.strictObject({
    year: z.number().nullable(),
    chapterId: z.string().nullable(),
    chapter: z.string().nullable(),
    readingOrder: z.number().nullable(),
    number: z.number().nullable(),
    state: LifeStateWire.nullable(),
  }),
  storyTime: z
    .strictObject({
      year: z.number(),
      month: z.number().optional(),
      day: z.number().optional(),
      state: LifeStateWire,
    })
    .nullable(),
  relatives: z.strictObject({
    parents: z.array(
      z.strictObject({
        id: z.string(),
        name: z.string(),
        type: z.string(),
        startYear: z.number().nullable(),
      }),
    ),
    children: z.array(
      z.strictObject({
        id: z.string(),
        name: z.string(),
        type: z.string(),
        startYear: z.number().nullable(),
      }),
    ),
    siblings: z.array(
      z.strictObject({
        id: z.string(),
        name: z.string(),
        kind: z.enum(['full', 'half', 'sibling']),
      }),
    ),
    partners: z.array(
      z.strictObject({
        id: z.string(),
        name: z.string(),
        unionId: z.string(),
        type: z.string(),
        startYear: z.number().nullable(),
        endYear: z.number().nullable(),
        endReason: z.string(),
      }),
    ),
  }),
});

const Moment = z.strictObject({
  year: z.int().min(-10000).max(10000),
  month: z.int().min(1).max(12).optional(),
  day: z.int().min(1).max(31).optional(),
});

const EraWire = z.strictObject({
  id: z.string(),
  name: z.string(),
  startYear: z.number(),
  endYear: z.number(),
  body: z.string(),
});

const EventWire = z.strictObject({
  id: z.string(),
  title: z.string(),
  start: StoryDateWire.nullable(),
  end: StoryDateWire.nullable(),
  startYear: z.number(),
  endYear: z.number(),
  categoryId: z.string(),
  regions: z.array(z.string()),
  characterIds: z.array(z.string()),
  formative: z.boolean(),
});

const ChartEventWire = EventWire.extend({ categoryPath: z.string(), categoryRoot: z.string() });

const StrandWire = z.strictObject({
  chapterId: z.string(),
  chapterTitle: z.string(),
  readingOrder: z.number().nullable(),
  number: z.number().nullable(),
  written: z.boolean(),
  strandId: z.string(),
  label: z.string(),
  primary: z.boolean(),
  startYear: z.number(),
  endYear: z.number(),
  povCharacterId: z.string().nullable(),
  characterIds: z.array(z.string()),
  placeIds: z.array(z.string()),
});

const CoverageWire = z.strictObject({
  from: z.number(),
  to: z.number(),
  gaps: z.array(z.strictObject({ from: z.number(), to: z.number() })),
  overlaps: z.array(
    z.strictObject({
      ids: z.tuple([z.string(), z.string()]),
      names: z.tuple([z.string(), z.string()]),
      from: z.number(),
      to: z.number(),
    }),
  ),
  backwards: z.array(z.strictObject({ id: z.string(), name: z.string() })),
});

const PersonInYearWire = z.strictObject({
  id: z.string(),
  name: z.string(),
  chinese: z.string(),
  familyIds: z.array(z.string()),
  birthYear: z.number().nullable(),
  state: LifeStateWire,
});

const YearViewWire = z.strictObject({
  year: z.number(),
  at: Moment,
  alive: z.array(z.strictObject({ id: z.string(), age: z.number(), dyingThisYear: z.boolean() })),
  dead: z.array(z.strictObject({ id: z.string(), deathYear: z.number() })),
  unborn: z.array(z.string()),
  unknown: z.array(z.string()),
  rows: z.array(PersonInYearWire),
  era: EraWire.nullable(),
  /** Every era covering the year; more than one is an overlap (WE-2). */
  eras: z.array(EraWire),
  events: z.array(EventWire),
  strands: z.array(StrandWire),
});

const ChartFiltersWire = z.strictObject({
  familyId: z.string().min(1).nullable().default(null),
  placeId: z.string().min(1).nullable().default(null),
  categoryId: z.string().min(1).nullable().default(null),
});

const OutlineStrandWire = z.strictObject({
  id: z.string(),
  label: z.string(),
  primary: z.boolean(),
  startYear: z.number(),
  endYear: z.number(),
  pov: z.string().nullable(),
  present: z.array(z.string()),
});

/** A37: the line each chapter's section starts on, 0-based. */
const SceneBreaksWire = z.record(EntryId, z.int().min(0));
/** SM-5: the line of a scene's bullet, 0-based, to the scene's own story year. */
const SceneYearsWire = z.record(z.string().regex(/^(0|[1-9]\d*)$/), z.int().min(-10000).max(10000));
/** PL-5: the scene outline text, the chapters' breaks, the scenes' years, and when it was last saved. */
const SceneOutlineWire = z.strictObject({
  text: z.string(),
  breaks: SceneBreaksWire,
  years: SceneYearsWire,
  modifiedAt: z.string().nullable(),
});
/** PL-5: one saved version of the scene outline. */
const SceneVersionSummary = z.strictObject({
  id: z.string().min(1),
  /** First and last save in this version. */
  at: z.string(),
  until: z.string(),
  scenes: z.int().min(0),
  chars: z.int().min(0),
});

const OutlineWire = z.strictObject({
  order: z.enum(['reading', 'story']),
  years: z.array(z.number()),
  cursorYear: z.number().nullable(),
  rows: z.array(
    z.union([
      z.strictObject({
        kind: z.literal('part'),
        id: z.string(),
        title: z.string(),
        number: z.number().nullable(),
        label: z.string(),
        missing: z.boolean(),
        chapterCount: z.number(),
      }),
      z.strictObject({
        kind: z.literal('chapter'),
        id: z.string(),
        title: z.string(),
        readingOrder: z.number(),
        number: z.number(),
        partId: z.string(),
        storyYear: z.number().nullable(),
        written: z.boolean(),
        strands: z.array(OutlineStrandWire),
      }),
    ]),
  ),
});

const Year = z.int().min(-10000).max(10000);

const SearchFiltersWire = z.strictObject({
  sections: z.array(CollectionName).optional(),
  familyId: EntryId.nullable().optional(),
  placeId: EntryId.nullable().optional(),
  yearFrom: Year.nullable().optional(),
  yearTo: Year.nullable().optional(),
});

const ChapterPageWire = z.strictObject({
  id: z.string(),
  title: z.string(),
  readingOrder: z.number(),
  number: z.number(),
  storyYear: z.number().nullable(),
  written: z.boolean(),
  strands: z.array(
    z.strictObject({
      id: z.string(),
      label: z.string(),
      primary: z.boolean(),
      startYear: z.number(),
      endYear: z.number().nullable(),
      pov: z.strictObject({ id: z.string(), name: z.string() }).nullable(),
      characters: z.array(
        z.strictObject({ id: z.string(), name: z.string(), state: LifeStateWire }),
      ),
      places: z.array(z.strictObject({ id: z.string(), name: z.string() })),
    }),
  ),
});

const RomanizationWire = z.strictObject({
  languages: z.array(
    z.strictObject({
      id: z.string(),
      label: z.string(),
      /** The system item ID in force for this language, or null for none. */
      systemId: z.string().nullable(),
      /** The checker for that system. Null with a system set means the app has no checker for it. */
      kind: z.enum(['pinyin', 'jyutping']).nullable(),
      /** Set when a system is in force but has no checker. */
      note: z.string().nullable(),
    }),
  ),
  systems: z.array(z.strictObject({ id: z.string(), label: z.string() })),
});

// ---------- snapshots and backup (M5) ----------

export const SnapshotWire = SnapshotManifest.extend({ id: z.string().min(1) });

/**
 * The IPC contract (ARCHITECTURE rule 3). Every channel the renderer can call
 * has a zod request and response schema. The preload validates both sides,
 * and the main process validates both sides again.
 */
export const contract = {
  'app.ping': {
    request: z.strictObject({ message: z.string().min(1).max(200) }),
    response: z.strictObject({ message: z.string(), receivedAt: z.iso.datetime() }),
  },
  'bible.list': {
    request: z.strictObject({}),
    response: z.strictObject({
      connection: z.enum(['connected', 'unavailable']),
      /** A plain-language explanation when the connection is unavailable. */
      message: z.string().optional(),
      bibles: z.array(BibleShelfItem),
    }),
  },
  /** Register a new, empty bible (ARCH-8). It does not open it. */
  'bible.create': {
    request: z.strictObject({
      slug: BibleSlug,
      name: BibleName,
      imprint: z.enum(IMPRINTS).optional(),
    }),
    response: z.strictObject({ bible: BibleSummary }),
  },
  /** Make a bible the current one; main loads its read model and search index. */
  'bible.open': {
    request: z.strictObject({ slug: BibleSlug }),
    response: z.strictObject({ bible: BibleSummary }),
  },
  'bible.current': {
    request: z.strictObject({}),
    response: z.strictObject({ bible: BibleSummary.nullable() }),
  },
  /** Entries in one collection, each with its field warnings (ED-10). */
  'entry.list': {
    request: z.strictObject({
      collection: CollectionName,
      trash: z.enum(['exclude', 'only', 'include']).default('exclude'),
    }),
    response: z.strictObject({ entries: z.array(WithWarnings) }),
  },
  /** One entry with its warnings (ED-10). */
  'entry.get': {
    request: EntryRef,
    response: z.strictObject({ entry: WireEntry, warnings: z.array(WireWarning) }),
  },
  'entry.create': {
    request: z
      .strictObject({ collection: CollectionName, data: z.record(z.string(), z.unknown()) })
      .superRefine(checkNewEntry),
    response: WithWarnings,
  },
  /**
   * Create several entries in one transaction: an in-tree action that makes a
   * person and the link to them (FT-2), or a batch load. All or nothing.
   */
  'entry.createMany': {
    request: z.strictObject({
      items: z
        .array(
          z
            .strictObject({ collection: CollectionName, data: z.record(z.string(), z.unknown()) })
            .superRefine(checkNewEntry),
        )
        .min(1)
        .max(2000),
    }),
    response: z.strictObject({ entries: z.array(WithWarnings) }),
  },
  /** Change some fields. Warnings come back; they never block the write (ED-10). */
  'entry.update': {
    request: z
      .strictObject({
        collection: CollectionName,
        id: EntryId,
        patch: z.record(z.string(), z.unknown()),
        ...Expect,
      })
      .superRefine(checkPatch),
    response: WithWarnings,
  },
  /** Move an entry to the trash (ED-5). */
  'entry.delete': { request: EntryRef.extend(Expect), response: WithWarnings },
  'entry.restore': { request: EntryRef.extend(Expect), response: WithWarnings },
  /**
   * A58 (PH-11): an undo or redo step that changes several entries, in one
   * transaction. Every entry must still have the `modifiedAt` the step read,
   * or nothing is written.
   */
  'entry.batch': {
    request: z.strictObject({
      ops: z
        .array(
          z.union([
            z
              .strictObject({
                op: z.literal('update'),
                collection: CollectionName,
                id: EntryId,
                patch: z.record(z.string(), z.unknown()),
                ...Expect,
              })
              .superRefine(checkPatch),
            EntryRef.extend({ op: z.literal('delete'), ...Expect }),
            EntryRef.extend({ op: z.literal('restore'), ...Expect }),
          ]),
        )
        .min(1)
        .max(2000),
    }),
    response: z.strictObject({ entries: z.array(WithWarnings) }),
  },
  /** Titles and sections for entry IDs, for link chips that may point anywhere. */
  'entry.lookup': {
    request: z.strictObject({ ids: z.array(EntryId).max(500) }),
    response: z.strictObject({
      entries: z.array(
        z.strictObject({
          id: z.string(),
          collection: CollectionName,
          title: z.string(),
          inTrash: z.boolean(),
        }),
      ),
    }),
  },
  'trash.list': {
    request: z.strictObject({}),
    response: z.strictObject({
      entries: z.array(z.strictObject({ collection: CollectionName, entry: WireEntry })),
      /** A55 (NB-6): notebook pages the phone deleted; they come back only from the phone. */
      notebookPages: z
        .array(
          z.strictObject({
            id: z.string(),
            firstLine: z.string(),
            caption: z.string(),
            deletedAt: z.string(),
          }),
        )
        .default([]),
    }),
  },
  /** Every editable list with usage counts (ED-8). */
  'lists.get': {
    request: z.strictObject({}),
    response: z.strictObject({ lists: z.array(WireList) }),
  },
  /** Rename an item and every entry that uses it, in one transaction (ED-8). */
  'lists.rename': {
    request: z.strictObject({
      listId: ListIdParam,
      itemId: z.string().min(1),
      label: z.string().trim().min(1, 'A list item needs a name.').max(200),
    }),
    response: z.strictObject({ updated: z.int().min(0), from: z.string() }),
  },
  'lists.addItem': {
    request: z.strictObject({
      listId: ListIdParam,
      label: z.string().trim().min(1, 'A list item needs a name.').max(200),
      parentId: z.string().min(1).nullable().default(null),
      /** ED-3: an undo step puts an item back under the ID the entries still hold, when that ID is free. */
      id: z.string().min(1).max(64).optional(),
      /** A47 (IP-9): the item's colour. */
      color: HexColor.nullable().optional(),
      /** A47 (IP-9, IP-10): extra values, such as an age group's `from` and `to`. */
      extra: ItemExtra.optional(),
    }),
    response: z.strictObject({ item: WireItem }),
  },
  'lists.removeItem': {
    request: z.strictObject({ listId: ListIdParam, itemId: z.string().min(1) }),
    response: z.strictObject({ ok: z.literal(true) }),
  },
  /**
   * Search the open bible (ARCH-2, SR-1, SR-2). Filters narrow the matches
   * by section, family, place and a year range.
   */
  'search.query': {
    request: z.strictObject({
      query: z.string().max(200),
      collections: z.array(CollectionName).optional(),
      filters: SearchFiltersWire.optional(),
      limit: z.int().min(1).max(100).default(20),
      /** A55 (SR-1): the Search screen also finds notebook pages; pickers leave this off. */
      notebook: z.boolean().optional(),
    }),
    response: z.strictObject({
      hits: z.array(
        z.strictObject({
          collection: z.union([CollectionName, z.literal('notebookPages')]),
          id: z.string(),
          title: z.string(),
          score: z.number(),
          snippet: z.string().default(''),
        }),
      ),
      /** How many entries matched before the limit cut the list. */
      total: z.int().min(0).default(0),
    }),
  },
  /** The page flushed its pending edits after `app.closeRequested`; main closes the window (or quits). */
  'app.flushed': {
    request: z.strictObject({}),
    response: z.strictObject({ ok: z.literal(true) }),
  },
  /** The review queue (ED-7): proposals with their diff against the live entry. */
  'proposal.list': {
    request: z.strictObject({ state: z.enum(['pending', 'approved', 'rejected']).optional() }),
    response: z.strictObject({ proposals: z.array(ProposalView) }),
  },
  'proposal.diff': {
    request: z.strictObject({ id: EntryId }),
    response: ProposalView,
  },
  /** Approve: apply through the write path. Refused when the entry changed since (a conflict). */
  'proposal.approve': {
    request: z.strictObject({ id: EntryId }),
    response: z.strictObject({ proposal: Proposal }),
  },
  /** Change the proposed values before approving. */
  'proposal.edit': {
    request: z.strictObject({ id: EntryId, data: z.record(z.string(), z.unknown()) }),
    response: z.strictObject({ proposal: Proposal }),
  },
  'proposal.reject': {
    request: z.strictObject({ id: EntryId }),
    response: z.strictObject({ proposal: Proposal }),
  },
  /** Compare again after a conflict: the entry as it is now becomes the base. */
  'proposal.refresh': {
    request: z.strictObject({ id: EntryId }),
    response: ProposalView,
  },
  /**
   * Development and test builds only: record a proposal as an importer or
   * Claude will (M5, M6). A packaged app does not register this channel.
   */
  'test.propose': {
    request: z.strictObject({
      source: z.enum(['import', 'claude', 'bulk']),
      op: z.enum(['create', 'update', 'delete']),
      collection: CollectionName,
      targetId: EntryId.nullable().default(null),
      data: z.record(z.string(), z.unknown()).default({}),
      reason: z.string().max(2000).default(''),
    }),
    response: z.strictObject({ proposal: Proposal }),
  },
  /**
   * Development and test builds only: seed a fixture bible as the importer
   * does, manuscript text included (IP-18 keeps `entry.createMany` from it).
   */
  'test.seed': {
    request: z.strictObject({
      items: z
        .array(
          z.strictObject({ collection: CollectionName, data: z.record(z.string(), z.unknown()) }),
        )
        .min(1)
        .max(2000),
    }),
    response: z.strictObject({ entries: z.array(WithWarnings) }),
  },
  /** The family tree from the read model: people, unions, parent links, FT-6 warnings. */
  'tree.get': {
    request: z.strictObject({}),
    response: z.strictObject({
      people: z.array(TreePersonWire),
      unions: z.array(TreeUnionWire),
      links: z.array(TreeLinkWire),
      warnings: z.array(TreeWarningWire),
      /** Stored node positions keyed by character ID (FT-10), or null before the first layout. */
      positions: TreePositions.nullable(),
    }),
  },
  /** Store the tree's node positions, after a new person is placed or the layout is tidied (FT-10). */
  'tree.savePositions': {
    request: z.strictObject({ positions: TreePositions }),
    response: z.strictObject({ ok: z.literal(true) }),
  },
  /** Ancestors and descendants of one person (FT-1). */
  'tree.lineage': {
    request: z.strictObject({ id: EntryId }),
    response: z.strictObject({ ancestors: z.array(z.string()), descendants: z.array(z.string()) }),
  },
  /** Save the tree as a PNG image through a save dialog (FT-9, A45). */
  'tree.export': {
    request: z.strictObject({
      /** FT-9 (A45): the tree rasterized in the renderer, as a base64 PNG data URL. */
      png: z
        .string()
        .regex(/^data:image\/png;base64,/)
        .max(60_000_000),
      fileName: z
        .string()
        .min(1)
        .max(120)
        .regex(/^[A-Za-z0-9 _.-]+$/),
    }),
    response: z.strictObject({ saved: z.boolean(), path: z.string().nullable() }),
  },
  /** Everything the character page shows (SM-1, CH-4), computed in main from the read model. */
  'character.page': {
    request: z.strictObject({ id: EntryId }),
    response: z.strictObject({ page: CharacterPageWire }),
  },
  /** The current story time and the year ages are shown at (TM-3). */
  'storyTime.get': {
    request: z.strictObject({}),
    response: StoryTimeResponse,
  },
  /** Set or clear the story time. It writes no entry (TM-5). */
  'storyTime.set': {
    request: z.strictObject({ time: StoryTimeValue.nullable() }),
    response: StoryTimeResponse,
  },
  /**
   * TL-2, TM-2, WE-3: everyone's state at a year or date, the era, the events
   * of that year, and the strands in it. Without a year, the story time.
   */
  'timeline.year': {
    request: z.strictObject({ at: Moment.optional() }),
    response: YearViewWire,
  },
  /** TL-5: the world events a character has lived through by a year, with ages. */
  'timeline.livedThrough': {
    request: z.strictObject({ characterId: EntryId, year: z.int().min(-10000).max(10000) }),
    response: z.strictObject({
      characterId: z.string(),
      year: z.number(),
      birthKnown: z.boolean(),
      state: LifeStateWire,
      events: z.array(
        z.strictObject({
          id: z.string(),
          title: z.string(),
          startYear: z.number(),
          endYear: z.number(),
          year: z.number(),
          age: z.number(),
          categoryId: z.string(),
          categoryPath: z.string(),
          formative: z.boolean(),
        }),
      ),
    }),
  },
  /** TL-7: two characters side by side across a year range, every year or every five. */
  'timeline.compare': {
    request: z.strictObject({
      a: EntryId,
      b: EntryId,
      from: z.int().min(-10000).max(10000),
      to: z.int().min(-10000).max(10000),
      step: z.union([z.literal(1), z.literal(5)]),
    }),
    response: z.strictObject({
      rows: z.array(
        z.strictObject({
          year: z.number(),
          a: LifeStateWire,
          b: LifeStateWire,
          gap: z.number().nullable(),
        }),
      ),
    }),
  },
  /** TL-6: everything the timeline draws, with the filters applied in main. */
  'timeline.chart': {
    request: z.strictObject({ filters: ChartFiltersWire.default(ChartFiltersWire.parse({})) }),
    response: z.strictObject({
      eras: z.array(EraWire),
      events: z.array(ChartEventWire),
      strands: z.array(StrandWire),
      lifespans: z.array(
        z.strictObject({
          id: z.string(),
          name: z.string(),
          familyIds: z.array(z.string()),
          placeNames: z.array(z.string()),
          birthYear: z.number(),
          deathYear: z.number().nullable(),
        }),
      ),
      undrawn: z.array(z.strictObject({ id: z.string(), name: z.string() })),
      coverage: CoverageWire,
    }),
  },
  /** WE-2: era gaps and overlaps across the bible's timeline span (IP-11), in plain words. Never blocking. */
  'timeline.eraCoverage': {
    request: z.strictObject({}),
    response: z.strictObject({ coverage: CoverageWire, messages: z.array(z.string()) }),
  },
  /** TM-4: the year a character is an age. Null with a reason when the birth is unknown. */
  'storyTime.anchorAge': {
    request: z.strictObject({ characterId: EntryId, age: z.int().min(0).max(300) }),
    response: z.strictObject({ year: z.number().nullable(), message: z.string() }),
  },
  /** TM-5: what "Use as strand year" would change, shown before it is written (ED-7). */
  'storyTime.promotePreview': {
    request: z.strictObject({ chapterId: EntryId, strandId: EntryId }),
    response: z.strictObject({
      chapterId: z.string(),
      chapterTitle: z.string(),
      strandId: z.string(),
      strandLabel: z.string(),
      year: z.number(),
      from: z.strictObject({ startYear: z.number(), endYear: z.number().nullable() }),
      to: z.strictObject({ startYear: z.number(), endYear: z.number().nullable() }),
      baseModifiedAt: z.string(),
      unchanged: z.boolean(),
    }),
  },
  /** TM-5: write the story time year into the strand, after the person approved the change. */
  'storyTime.promote': {
    request: z.strictObject({
      chapterId: EntryId,
      strandId: EntryId,
      baseModifiedAt: z.string().min(1),
    }),
    response: WithWarnings,
  },
  /** PL-5 (A36), SM-5: the scene outline, one bulleted text per bible with the chapters' breaks and the scenes' years, kept in meta and never an entry. */
  'sceneOutline.get': {
    request: z.strictObject({}),
    response: SceneOutlineWire,
  },
  /** Replace the text, breaks and years. A save opens a new version only when the latest one opened more than `outlineVersionDays` days ago. */
  'sceneOutline.set': {
    request: z.strictObject({
      text: z.string().max(2_000_000),
      breaks: SceneBreaksWire.default({}),
      years: SceneYearsWire.default({}),
      /**
       * A58 (PH-10): the `modifiedAt` of the outline this text was typed on
       * (null when none was stored); an outline changed since is refused, never
       * overwritten.
       */
      expectModifiedAt: z.string().min(1).nullable().optional(),
    }),
    response: SceneOutlineWire,
  },
  /** The saved versions, newest first, without their text. */
  'sceneOutline.versions': {
    request: z.strictObject({}),
    response: z.strictObject({ versions: z.array(SceneVersionSummary) }),
  },
  /** One version with its text, breaks and years. */
  'sceneOutline.version': {
    request: z.strictObject({ id: z.string().min(1) }),
    response: SceneVersionSummary.extend({
      text: z.string(),
      breaks: SceneBreaksWire,
      years: SceneYearsWire,
    }),
  },
  /** Make a version the current outline again; the restore is a new version of its own. */
  'sceneOutline.restore': {
    request: z.strictObject({ id: z.string().min(1) }),
    response: SceneOutlineWire,
  },
  /** PL-2: the outline grid, in reading order or story-year order, with the story-time cursor. */
  'outline.get': {
    request: z.strictObject({
      order: z.enum(['reading', 'story']).default('reading'),
      cursorYear: z.int().min(-10000).max(10000).nullable().default(null),
    }),
    response: OutlineWire,
  },
  /** One chapter with its strands, the characters present and their ages, and its places. */
  'chapter.page': {
    request: z.strictObject({ id: EntryId }),
    response: z.strictObject({ page: ChapterPageWire }),
  },
  /**
   * PL-3: move a chapter to a place in a part (its own or another, where it
   * takes the target part). Story years never change. Returns what changed,
   * for undo. KB-3: also a part among all the parts.
   */
  'plot.reorder': {
    request: z.union([
      z.strictObject({
        kind: z.literal('chapters'),
        groupId: EntryId,
        movedId: EntryId,
        toIndex: z.int().min(0).max(5000),
      }),
      z.strictObject({
        kind: z.literal('parts'),
        movedId: EntryId,
        toIndex: z.int().min(0).max(5000),
      }),
    ]),
    response: z.strictObject({
      collection: z.enum(['chapters', 'parts']),
      /** For each entry that changed, the order fields before and after (a chapter's reading order and part, a part's number). */
      changes: z.array(
        z.strictObject({
          id: z.string(),
          before: z.record(z.string(), z.unknown()),
          after: z.record(z.string(), z.unknown()),
        }),
      ),
    }),
  },
  /**
   * KB-3: a new chapter made from a part heading, last in that part, with one
   * primary strand at the given story year. Chapters after it move up in
   * reading order as far as they must; all of it is one transaction. Returns
   * the new chapter and the reading-order changes, for one undo step.
   */
  'outline.newChapter': {
    request: z.strictObject({
      partId: EntryId,
      title: z.string().trim().min(1).max(500),
      year: z.int().min(-10000).max(10000),
      /** A37: place it right after this chapter of the part, else last in the part. */
      afterId: EntryId.optional(),
    }),
    response: z.strictObject({
      entry: WireEntry,
      changes: z.array(
        z.strictObject({
          id: z.string(),
          before: z.record(z.string(), z.unknown()),
          after: z.record(z.string(), z.unknown()),
        }),
      ),
    }),
  },
  /** CU-2: the cultural entries of a community that apply in a year. */
  'culture.entriesFor': {
    request: z.strictObject({
      communityId: z.string().min(1),
      year: z.int().min(-10000).max(10000),
    }),
    response: z.strictObject({ entries: z.array(WireEntry) }),
  },
  /** PC-1: a place in a year, with the places it sits in and the places inside it. */
  'place.describe': {
    request: z.strictObject({ id: EntryId, year: z.int().min(-10000).max(10000) }),
    response: z.strictObject({
      id: z.string(),
      path: z.string(),
      description: z
        .strictObject({
          startYear: z.number().nullable(),
          endYear: z.number().nullable(),
          text: z.string(),
        })
        .nullable(),
      children: z.array(z.strictObject({ id: z.string(), title: z.string() })),
    }),
  },
  /** GL-1: the romanization system for each language, and the choices available. */
  'romanization.get': { request: z.strictObject({}), response: RomanizationWire },
  'romanization.set': {
    request: z.strictObject({
      languageId: z.string().min(1),
      systemId: z.string().min(1).nullable(),
    }),
    response: RomanizationWire,
  },
  /** GL-1: check a romanization against its language's system, for a form before it saves. */
  'romanization.check': {
    request: z.strictObject({ languageId: z.string().min(1), text: z.string().max(500) }),
    response: z.strictObject({ ok: z.boolean(), message: z.string() }),
  },
  /** A41: what each community is like overall, by community ID (kept in meta, not an entry). */
  'community.notes.get': {
    request: z.strictObject({}),
    response: z.strictObject({ notes: z.record(z.string(), z.string()) }),
  },
  'community.notes.set': {
    request: z.strictObject({
      communityId: z.string().min(1),
      text: z.string().max(20_000),
    }),
    response: z.strictObject({ notes: z.record(z.string(), z.string()) }),
  },
  /** BK-1: the snapshots of the open bible, newest first, and how many are kept. */
  'snapshot.list': {
    request: z.strictObject({}),
    response: z.strictObject({ snapshots: z.array(SnapshotWire), keep: z.int().min(1) }),
  },
  'snapshot.take': {
    request: z.strictObject({}),
    response: z.strictObject({ snapshot: SnapshotWire }),
  },
  /** BK-2: restore a snapshot after taking one of the present state. */
  'snapshot.restore': {
    request: z.strictObject({ id: z.string().min(1).max(64) }),
    response: z.strictObject({ restored: SnapshotWire, safety: SnapshotWire }),
  },
  'snapshot.keep': {
    request: z.strictObject({ keep: z.int().min(1).max(1000) }),
    response: z.strictObject({ keep: z.int().min(1) }),
  },
  /** BK-3: write the whole bible to one JSON file the person chooses. Null path when cancelled. */
  'backup.export': {
    request: z.strictObject({}),
    response: z.strictObject({
      path: z.string().nullable(),
      counts: z.record(z.string(), z.int().min(0)),
    }),
  },
  /** BK-3: make a new bible from an exported file the person chooses. Null bible when cancelled. */
  'backup.import': {
    // A57: without a slug and name, the new bible takes the file's name and a free ID.
    request: z.strictObject({ slug: BibleSlug.optional(), name: BibleName.optional() }),
    response: z.strictObject({
      bible: BibleSummary.nullable(),
      counts: z.record(z.string(), z.int().min(0)),
    }),
  },
  /** Open a link in the system browser. Only allowlisted hosts are opened. */
  'app.openExternal': {
    request: z.strictObject({ url: z.string().min(1).max(2000) }),
    response: z.union([
      z.strictObject({ ok: z.literal(true) }),
      z.strictObject({ ok: z.literal(false), message: z.string() }),
    ]),
  },
  ...appContract,
  /** WT-1 writing tools over Datamuse (src/shared/ipcWords.ts). */
  ...wordsContract,
  // A60 (EX-2): the sitting's counts (src/shared/ipcSitting.ts).
  ...sittingContract,
  // A61 (MU-1 to MU-7): Spotify, the shelves and the covers (src/shared/ipcMusic.ts).
  ...musicContract,
  // A55
  ...notebookContract,
  // A58 U5: sentences that wait for the desk (src/shared/ipcCapture.ts).
  ...captureContract,
  /** M7 sessions and manuscript (src/shared/ipcSession.ts). */
  ...sessionContract,
  ...claudeContract,
  /** M8 alignment check (src/shared/ipcContinuity.ts). */
  ...continuityContract,
  // a47-guard: housekeeping (IP-16) and the manuscript lock (IP-18), src/shared/ipcGuard.ts.
  ...guardContract,
  // A58 P4: capabilities, freshness and the phone key (src/shared/ipcPwa.ts).
  ...pwaContract,
  // a47-model
  /** IP-8: move a list item to `index` in the stored order (the order every list and select shows). */
  'lists.move': {
    request: z.strictObject({
      listId: ListIdParam,
      itemId: z.string().min(1),
      index: z.int().min(0),
    }),
    response: z.strictObject({ from: z.int().min(0), to: z.int().min(0) }),
  },
  /** IP-8: put a list item under another, or at the top level with null. */
  'lists.setParent': {
    request: z.strictObject({
      listId: ListIdParam,
      itemId: z.string().min(1),
      parentId: z.string().min(1).nullable(),
    }),
    response: z.strictObject({ from: z.string().nullable(), to: z.string().nullable() }),
  },
  /** IP-9, IP-10: recolour an item, or change its extra values (null removes a key). */
  'lists.setItem': {
    request: z.strictObject({
      listId: ListIdParam,
      itemId: z.string().min(1),
      color: HexColor.nullable().optional(),
      extra: z.record(z.string(), z.union([z.string(), z.number(), z.null()])).optional(),
    }),
    response: z.strictObject({ item: WireItem }),
  },
  /** IP-10, IP-11, IP-14: the bible's settings, defaults filled in. */
  'settings.get': {
    request: z.strictObject({}),
    response: BibleSettings,
  },
  /** Change any part of the bible's settings; the response is the whole settings after the change. */
  'settings.set': {
    request: BibleSettingsPatch,
    response: BibleSettings,
  },
  /** IP-12: the default eras a new bible copies, in order. */
  'eraDefaults.get': {
    request: z.strictObject({}),
    response: z.strictObject({ rows: z.array(EraDefaultRow) }),
  },
  /** IP-12: replace the default eras. */
  'eraDefaults.set': {
    request: z.strictObject({ rows: z.array(EraDefaultRow).max(200) }),
    response: z.strictObject({ rows: z.array(EraDefaultRow) }),
  },
} as const;

export type Channel = keyof typeof contract;
export type Request<C extends Channel> = z.input<(typeof contract)[C]['request']>;
export type Response<C extends Channel> = z.output<(typeof contract)[C]['response']>;

export const CHANNELS = Object.keys(contract) as Channel[];

export function isChannel(name: unknown): name is Channel {
  return typeof name === 'string' && Object.hasOwn(contract, name);
}

/** Events the main process pushes to the renderer. */
export const events = {
  /** The list of bibles or the current bible changed. */
  'bibles.changed': z.strictObject({ current: BibleSummary.nullable() }),
  'bible.changed': z.strictObject({
    bible: z.string(),
    collection: z.string(),
    id: z.string(),
    op: z.enum(['create', 'update', 'softDelete', 'restore', 'purge']),
  }),
  /** Cmd+Z and Shift+Cmd+Z (ED-3), and Cmd+T for the Story Time dialog (TM-1), caught in main before the page or the menu sees them. */
  'app.command': z.strictObject({ command: z.enum(['undo', 'redo', 'storyTime']) }),
  /** The window is closing or the app is quitting; the page flushes pending edits and answers `app.flushed`. */
  'app.closeRequested': z.strictObject({ hasBible: z.boolean(), quitting: z.boolean() }),
  'proposals.changed': z.strictObject({ bible: z.string() }),
  /** A list changed: an item added, renamed, or removed. */
  'lists.changed': z.strictObject({ bible: z.string() }),
  /** The story time was set or cleared (TM-3). */
  'storyTime.changed': z.strictObject({ bible: z.string() }),
  /** The tree's stored positions changed: a move, a tidy, or an undo of one (FT-11, ED-3). */
  'tree.changed': z.strictObject({ bible: z.string() }),
  /** The whole bible was replaced by a restore or a file import; views reload everything. */
  'bible.reloaded': z.strictObject({
    bible: z.string(),
    message: z.string(),
    /** A58 (PH-8): it changed somewhere else; views redraw in place, typing kept. */
    elsewhere: z.literal(true).optional(),
  }),
  ...claudeEvents,
  ...appEvents,
  // A61: the account, the reading line, a shelf, the wake.
  ...musicEvents,
  // a47-model
  /** The bible's settings changed (A47: numbers, the culture unit, templates). */
  'settings.changed': z.strictObject({ bible: z.string() }),
  /**
   * A56 (FN-7): a bridge pull changed questions from the phone; the page's
   * undo history claims the steps with `notebook.claimSteps`.
   */
  'notebook.questions': z.strictObject({ bible: z.string() }),
} as const;

export type EventName = keyof typeof events;
export type EventPayload<E extends EventName> = z.output<(typeof events)[E]>;

export function isEventName(name: unknown): name is EventName {
  return typeof name === 'string' && Object.hasOwn(events, name);
}

/** IPC wire channel names are prefixed so nothing else can collide with them. */
export const wireChannel = (c: Channel): string => `nc:${c}`;
export const wireEvent = (e: EventName): string => `nc-event:${e}`;

export class IpcValidationError extends Error {
  override name = 'IpcValidationError';
}

export function parseRequest<C extends Channel>(channel: C, payload: unknown) {
  const result = contract[channel].request.safeParse(payload);
  if (!result.success) {
    throw new IpcValidationError(
      `The request for ${channel} is not valid: ${z.prettifyError(result.error)}`,
    );
  }
  return result.data as z.output<(typeof contract)[C]['request']>;
}

export function parseResponse<C extends Channel>(channel: C, payload: unknown): Response<C> {
  const result = contract[channel].response.safeParse(payload);
  if (!result.success) {
    throw new IpcValidationError(
      `The response for ${channel} is not valid: ${z.prettifyError(result.error)}`,
    );
  }
  return result.data as Response<C>;
}

/**
 * A57: what travels beside a request. `bible` is the bible the renderer's
 * workspace was opened on; main refuses a write carrying one that is not the
 * open bible (`src/main/ipc/offline.ts`), so no write lands in another bible.
 */
export const CallContext = z.strictObject({ bible: BibleSlug.optional() });
export type CallContext = z.infer<typeof CallContext>;

/** The context sent with a request, or an invalid request error. */
export function parseCallContext(raw: unknown): CallContext {
  if (raw === undefined || raw === null) return {};
  const result = CallContext.safeParse(raw);
  if (!result.success) {
    throw new IpcValidationError(
      `The request context is not valid: ${z.prettifyError(result.error)}`,
    );
  }
  return result.data;
}

/** The shape of `window.api`, the only thing the preload exposes. */
export interface Api {
  invoke<C extends Channel>(
    channel: C,
    request: Request<C>,
    context?: CallContext,
  ): Promise<Response<C>>;
  on<E extends EventName>(event: E, listener: (payload: EventPayload<E>) => void): () => void;
}
