# A60 common brief: the experience section

Tommy, 2026-12-03: after the design standard (A59) landed on main, "spin up opus agents to go build based on what just got to main". The plan is `docs/EXPERIENCE-2026-12-03.md`; its decisions page answered D1 (keep `SL-1`: nothing on close) and D2 (drop the help line); D3 to D8 stand as the plan recommends.

Read, in this order: `SPEC.md` section 5.30 (EX-1 to EX-11, binding; your package names its criteria), `docs/EXPERIENCE-2026-12-03.md` ("How each piece fits what is built" and the build plan), `docs/design/DESIGN.md` (the brand book: every rule names a token), `docs/design/tokens.json`, `docs/ARCHITECTURE.md` (binding; "The design standard, A59" tells you where A59 put things), `docs/briefs/A59-common.md` rules 1 to 11 (they apply here with the changes below), then the code and tests you own.

## Where the work happens

- Integration branch `a60-experience`, cut from `main` at 514f02a (A59 merged and installed). Each builder works in `.claude/worktrees/<branch>` on its own branch off `a60-experience`, made by the architect, with `node_modules` symlinked to the main checkout (never commit it; `git ls-files node_modules` must print nothing). The architect merges; builders never merge, rebase, push or touch another worktree or the main checkout.
- Nothing reaches `main` and nothing is pushed: pushing main reinstalls Tommy's desktop app. No Atlas, no keychain, no Netlify, no network in tests. Tests use the local memory replica set and the fixture novel only.
- Wave 0 is `a60-foundation` and `a60-sound` at once (file-disjoint). Wave 1 is five builders on top of wave 0: `a60-chips`, `a60-sitting`, `a60-words`, `a60-ornament`, `a60-shelf`. Wave 2 is `a60-finish` alone.

## Changes to the A59 rules

- Rule 2: `theme.css` and `scripts/theme-tokens.ts` belong to `a60-foundation`; after wave 0 nobody else edits them. `src/shared/ipc.ts`, `ipcPhone.ts`, `src/main/ipc/handlers.ts` and `bibleHandlers.ts` are shared files: fewest lines, listed in the report.
- Rule 3: the old token names are gone (A59 finish); `tests/unit/design-tokens.test.ts` fails on any old name under `src/renderer/src`. Use only the names of `tokens.json`. `--time-ink` exists for an age or a year as small text in the time hue.
- Rule 5 stands and is stricter than it reads: an empty state says what is missing and never how (`EX-8`). A `<kbd>` reads its text from `src/shared/shortcuts.ts` once that exists (`EX-7`).
- Rule 8 as A59 has it after bbbbf43: this Mac has 64 GB and 12 cores; no slot, no `--workers=1`; run `npm run typecheck`, `npx eslint <files>`, `npx prettier --check <files>`, `npm run test:unit`, then the e2e or web files you own or could have broken (`npx electron-vite build && npx playwright test tests/e2e/<x>.spec.ts`). Never the journey, never the packaged smoke test, never a visible window.
- Rule 7 stands: do not edit `SPEC.md`, `PROGRESS.md`, `docs/ARCHITECTURE.md`, `docs/EXPERIENCE-2026-12-03.md` or `fixtures/expected/`. Report a criterion whose wording the build proves wrong; do not bend the build to it.

## Shared facts every package relies on

- The story year and the chapter being written: `useStoryTime()` in `src/renderer/src/workspace/storyTime.tsx`; ages through `stateIn` (`src/shared/domain/timeline.ts`) and the words in `bookmarkAge` (`src/shared/domain/bookmark.ts`).
- Undo: `Command<Op>` in `src/shared/domain/undo.ts`; commands are made in `src/shared/undoCommands.ts`, `workspace/sessions/common.tsx` (`updateWithUndo`, `editCommand`), `workspace/editor.tsx` and the dialogs; the history UI is `workspace/undoControls.tsx` (status bar) and `workspace/undo.tsx` (the provider).
- Meta documents: written only through `Repository.writeMeta` (`src/main/db/repository.ts`); `src/shared/phoneWaits.ts` with migration `017-phone-waits.ts` and the `capture.waits*` channels are the model for a new meta document with its own channels. `LATEST_SCHEMA_VERSION` is the migration count (`src/main/db/migrations/index.ts`); a new migration is a file plus its entry there and the fingerprint rows `tests/unit/schema-fingerprint.test.ts` (`PH-20`) asks for.
- Channels: every channel is in `src/shared/ipc.ts` (or a sibling contract file it spreads in) and marked `phone` or `desk` in `src/shared/ipcPhone.ts`; `tests/unit/ipc-phone.test.ts` walks the contract. Handlers live in `src/main/ipc/handlers.ts` (bible-free) and `bibleHandlers.ts` (open bible).
- The imprint: `src/shared/imprints.ts` (`IMPRINTS`, `IMPRINT_INFO`, `RAIL_SCREENS`, `railName`), `ImprintProvider` and `useImprint()` in `src/renderer/src/appearance.ts`.
- Datamuse: `src/shared/domain/words.ts` (pure: kinds, `wordQuery`, result parsing), `src/main/words/datamuse.ts` (the fetch), `src/shared/ipcWords.ts` (`words.lookup`, a phone channel), `tests/unit/words.test.ts`. No e2e row reaches Datamuse.
- Icons today: `src/renderer/src/workspace/phone/icons.tsx` (a `PATHS` table, 24px, used by `PhoneFrame.tsx`). The desk has none. The phone's PNG icons are drawn by `scripts/make-web-icons.ts` (pure, no browser) into `src/web/public/icons/`; the Mac app has no icon of its own (`electron-builder.yml` has no `mac.icon`).

## Report

As A59-common rule 11: what you built per criterion, the commands you ran with their last lines, new and changed test names, lines changed in files you do not own, anything not done with the reason, failures as failures. Also: any API the wave 1 builders will call (export names, file paths, channel names), in a short "For wave 1" section, since the architect pastes it into their briefs.
