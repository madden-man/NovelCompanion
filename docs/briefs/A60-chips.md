# A60 chips: the age on every person chip

Branch `a60-chips`, worktree `.claude/worktrees/a60-chips`, off `a60-experience` with wave 0 merged. Read `docs/briefs/A60-common.md` first, then the "For wave 1" section of the foundation report pasted at the end of this brief. Criteria: `EX-1`, and `EX-9`'s counting number where an age shows.

You own: `src/renderer/src/workspace/fields.tsx` (the ref chips only), `workspace/sessions/relevantBody.tsx` (the In this scene row), `workspace/captureChips.tsx`, `workspace/backstory/BackstoryView.tsx` (the head bar's picked person), `workspace/notebook.tsx` (character links), `workspace/personChip.tsx` and `personChip.css` (wave 0 made them; you may extend, not redesign), and the phone files that draw these chips (`workspace/phone/*` where a chip names a character: read `PhoneFrame.tsx` and the sheets; the phone keeps 44px targets and 16px text, `PH-26`, `PH-32`). Tests you own: `tests/e2e/session.spec.ts`, `editing.spec.ts`, `capture.spec.ts`, `backstory.spec.ts` rows you add; `tests/web/*.spec.ts` rows that cover a phone chip.

## What to build

1. **Reference fields** (`fields.tsx`: `RefSelect`, `RefField`, `RefsField`, `RefPairField`): when the field's spec names the `characters` collection (read how `found` is built; the spec's collections are on `spec`), draw each value through `PersonChip` with the story year from `useStoryTime()` and the `remove` control the chip offers (same `aria-label` text as today, so the `editing.spec.ts` rows that remove a character keep passing). Other collections keep their plain chip. The `(in the trash)` suffix stays as a `caption` span after the chip.
2. **In this scene** (`relevantBody.tsx`, the `Editable kind="chips"` at `data-testid="scene-characters"`): the chips the Editable draws for present characters become `PersonChip`s. Read `workspace/editable/Editable.tsx`'s chips kind: if it takes a `renderChip` (or similar) prop, add one with the fewest lines and keep the picker; if not, add that prop there (list it in the report as a line in a file you do not own). The desk tile's age already counts (wave 0).
3. **Capture slip** (`captureChips.tsx`): the Character chip of a moment fact shows the person's age at the fact's year (the Year chip's value, else the story year) as `PersonChip` would, keeping the chip's live select behaviour (the chip is a control that re-routes; the age sits after the name inside it). Test ids stay.
4. **Backstory head bar** (`BackstoryView.tsx`): the picked person's name beside Add a moment becomes a `PersonChip` with the age at the story year (`SM-9`).
5. **Notebook** (`notebook.tsx`): where a page row names characters, each becomes a `PersonChip` that opens the character.
6. **The phone**: wherever the phone draws a chip that names a character, use the same component; the age text is 16px or more (`PH-32`); no other phone change. If the phone draws none, say so.
7. **Story time dialog**: unchanged (it keeps its age column).

Every age moves with the dial (the hook inside `PersonChip`) and switches under reduced motion.

## Tests

- `session.spec.ts`: "EX-1 the In this scene chips carry the age at the story year and follow the dial" (open the desk on the fixture's chapter; read a chip's `person-chip-age`; move the year with the dial by ten (Shift Right on the dial, `DS-6`); the age reads ten more; a character born after the year reads `born <year>`).
- `editing.spec.ts`: "EX-1 a world event's characters show their ages at the story year and the remove control still works".
- `capture.spec.ts`: "EX-1 the Character chip of a moment fact shows the age at the fact's year".
- `backstory.spec.ts`: "EX-1 the picked person in the head bar carries the age".
- Unit: `tests/unit/person-chip.test.ts` rows for anything you add to `chipAge` or the chip.

Run the e2e files you touched one by one after `npx electron-vite build`. Every existing row in them must still pass; a row you must change because the chip's markup changed is listed in the report with why.

## For wave 1 (from the foundation report)

- `src/renderer/src/workspace/personChip.tsx`: `PersonChip({ character: Entry, year: number, onOpen?: () => void, remove?: { label: string; onClick: () => void } })`; test ids `person-chip` (with `data-id`) and `person-chip-age`. `chipAge(state: LifeState): { text: string; warn: boolean }` is in `src/shared/domain/bookmark.ts`.
- `src/shared/domain/counting.ts` (pure): `startCount`, `countAt`, `easeOut`, `reducedMotion(ask)`, types `FrameClock`, `CountOptions`. `src/renderer/src/workspace/useCountingNumber.ts`: `useCountingNumber(value: number | null, ms = 320): number | null` and `prefersReducedMotion()`. The desk tile age already counts.
- `src/shared/domain/undo.ts`: `Command<Op>` has `at?: number`, `touched?: { collection: EntryCollection; id: string }`, `verb?: SittingVerb` (`'added' | 'changed' | 'removed' | 'restored' | 'moved' | 'decided'`). `editCommand` (in `src/shared/domain/undoRunner.ts`, not `common.tsx`) sets all three with verb `changed`; `createCommand`, `deleteCommand`, `restoreCommand` and every other command set nothing yet.
- `src/shared/domain/sitting.ts`: `sittingCounts(steps): SittingCounts` (`Record<string, number>` keyed `${verb} ${collection}` plus `OTHER`), `sittingSummary(counts, startedAt, now?)`, `lastSittingLine(last, now: Date)`, `sittingNoun(collection, n)`. A sitting begun on an earlier day reads "Since 13:05 on Tuesday 2 December: ...".
- `src/shared/sittings.ts`: `SITTINGS_META_ID`, zod `Sitting = { startedAt: ISO, endedAt: ISO, counts: Record<string, int> }`, `SittingsDoc`, `readLastSitting(doc)`.
- Channels (`src/shared/ipcSitting.ts`): `sitting.note` (request `Sitting`, response `{}`; desk; a write channel that raises `rev`; replaces the last note; no debounce on the main side, the two-second limit is the renderer's) and `sitting.last` (request `{}`, response `{ last: Sitting | null }`; phone; needs an open bible). Migration `019-sittings.ts`; `LATEST_SCHEMA_VERSION` is 19.
- `src/shared/shortcuts.ts`: `SHORTCUTS: readonly { id, keys, does, aria }[]`, `SHORTCUT_IDS`, `ShortcutId`, `keys(id)` ("Cmd K"), `ariaKeys(id)` ("Meta+K"). Ids: capture, ask, year, undo, redo, lectern, file, askInstead, rename, indent, outdent, chapterUp, chapterDown, close.
- `src/renderer/src/icons.tsx`: `Icon({ name: IconName, size?: 18 | 24, className? })`, default 18, class `icon`, stroke 1.5 at 18 and 2 at 24; `ICON_PATHS`, `IconName` (the ten `RailScreen`s plus people, world, search, plus, undo, redo, back, down, more; data in `iconPaths.ts`). `workspace/phone/icons.tsx` re-exports `Icon` at 24px with `ph-icon`. The mark: `src/renderer/src/mark.svg`, `mark.tsx` exports `AppMark` (already in the header `h1` at 20px, test id `app-mark`) and `MARK_URL`. `scripts/app-icon.ts` writes `build/icon.icns` and the three phone PNGs.
- `bible.list` answers `{ connection, message?, bibles: { id, name, imprint }[] }` (`BibleShelfItem`); `bible.create`, `bible.open` and `bible.current` still answer `{ id, name }`.
- `theme.css` selector forms: the root forms as before, plus for saga, fantasy and poetry the element forms `[data-imprint='x']` (light tokens, aliases, `--font-display`, `--settle`), `:root:not([data-theme='light']) [data-imprint='x']` under the dark media query, and `:root[data-theme='dark'] [data-imprint='x']`. A shelf card only needs `data-imprint={bible.imprint}`.
