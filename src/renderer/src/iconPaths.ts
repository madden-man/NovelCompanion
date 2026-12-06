import type { RailScreen } from '../../shared/imprints';

/**
 * A60 (EX-6): the path data of the app's line icons, one table for the desk
 * and the phone (`icons.tsx` draws them). Copied by hand from the Lucide set
 * (ISC, notice in `LICENSES/lucide.txt`) on its 24 unit grid; Lucide's
 * circles and rects are written as path arcs so each icon is one path.
 */

const CIRCLE_10 = 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z';

/** One icon per rail screen (`RAIL_SCREENS`), named after the Lucide icon it copies. */
const RAIL: Record<RailScreen, string> = {
  // book-open
  desk: 'M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2zM22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z',
  // users
  characters:
    'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
  // network
  tree: 'M17 16h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1zM3 16h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1zM10 2h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3M12 12V8',
  // list
  outline: 'M3 12h.01M3 18h.01M3 6h.01M8 12h13M8 18h13M8 6h13',
  // globe
  timeline: `${CIRCLE_10}M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20`,
  // history
  backstory: 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M12 7v5l4 2',
  // check-check
  continuity: 'M18 6 7 17l-5-5M22 10l-7.5 7.5L13 16',
  // circle-help
  questions: `${CIRCLE_10}M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01`,
  // landmark
  culture: 'M3 22h18M6 18v-7M10 18v-7M14 18v-7M18 18v-7M12 2l8 5H4z',
  // type
  words: 'M4 7V4h16v3M9 20h6M12 4v16',
};

/** The phone's names (A58 U1), each a Lucide icon. */
const PHONE = {
  // users
  people: RAIL.characters,
  // globe
  world: RAIL.timeline,
  // search
  search: 'M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0zM21 21l-4.3-4.3',
  // plus
  plus: 'M5 12h14M12 5v14',
  // undo-2
  undo: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11',
  // redo-2
  redo: 'M15 14l5-5-5-5M20 9H9.5A5.5 5.5 0 0 0 4 14.5 5.5 5.5 0 0 0 9.5 20H13',
  // chevron-left
  back: 'M15 18l-6-6 6-6',
  // chevron-down
  down: 'M6 9l6 6 6-6',
  // ellipsis
  more: 'M13 12a1 1 0 1 1-2 0 1 1 0 0 1 2 0zM20 12a1 1 0 1 1-2 0 1 1 0 0 1 2 0zM6 12a1 1 0 1 1-2 0 1 1 0 0 1 2 0z',
  // music (A61, MU-4)
  music: 'M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
} as const;

/** Every icon's path data on Lucide's 24 unit grid. `outline` is the rail's and the phone's. */
export const ICON_PATHS = { ...RAIL, ...PHONE } as const satisfies Record<string, string>;

export type IconName = keyof typeof ICON_PATHS;
