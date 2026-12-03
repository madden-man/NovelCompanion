# A60 finish: empty states, the review fixes, the six-theme review

Branch `a60-finish`, worktree `.claude/worktrees/a60-finish`, off `a60-experience` with every wave 1 package merged. Read `docs/briefs/A60-common.md` first. You own every file this brief names; the records (`SPEC.md`, `PROGRESS.md`, `docs/ARCHITECTURE.md`) are the architect's: give them the evidence. Each lettered part is its own commit or series.

## A. Empty states (EX-8)

One component, `src/renderer/src/workspace/emptyState.tsx` (+ `.css`): `<EmptyState sentence="No moments for Dawn yet." action={{ label: 'Add a moment', onClick }} testId? />` renders a `p` in `body` `--ink-2` and, when `action` is given, one primary button beside it (`btn primary`, 32px, the screen's own add control, so the button does exactly what the screen's add does, at the story year where that applies). The sentence states a fact and never tells how (`IP-19`). Phone: the same component, the button 44px tall (`PH-35`), under `[data-phone]`.

Every "No X yet" line in the renderer takes it (grep `No [a-z ]+ yet` under `src/renderer/src`). The sites and their actions:

| Site | Sentence | Action |
|---|---|---|
| `App.tsx` chooser | done by `a60-shelf` ("No bibles yet." + New bible) | check it uses the component |
| `backups.tsx` | "No snapshots yet." | Take a snapshot |
| `undoControls.tsx` | "Nothing changed yet." (done by `a60-sitting`) | none |
| `listsScreen.tsx` items, families, eras | "No items yet.", "No families yet.", "No eras yet." | Add an item / Add a family / Add an era (the screen's add) |
| `culture.tsx` communities (two sites), places, glossary terms | "No communities yet.", "No places yet.", "No glossary terms yet." (the glossary now lives on the words screen: find where that line went) | Add a community / Add a place / New term |
| `sessions/SessionsView.tsx` | "No questions yet." / "No question is in this state." | New question / none |
| `sessions/relevantBody.tsx` relatives line | "No parents or partner in the family tree yet." | Open the tree |
| `sessions/manuscript.tsx` | "No chapters yet." | none (chapters are made on the Outline: the button opens the Outline) |
| `outline/Scenes.tsx` versions | "No versions yet." | none |
| `outline/StrandPopover.tsx` | "No strand yet." | Add a strand |
| `outline/Parts.tsx` | "No parts yet." | Add a part |
| `phone/PhoneFrame.tsx` changes | "Nothing changed yet." | none |
| Backstory, a person with no moments (`BackstoryView.tsx`, the person view) | "No moments for <name> yet." | Add a moment (at the story year) |
| `words/Sound.tsx` | "No lines yet." (done by `a60-words`) | none |
| `words/LookUp.tsx` | the `words-empty` line | none |

`Zh.tsx`'s "No romanization yet" inside a term's hover is not an empty state (it is a field's value) and stays. `relevantBody.tsx` line about 830 "No event category yet." is an error line and stays. Where a "(none yet)" or "None yet" caption marks an empty field inside an editor (`fields.tsx`), it is a field, not a screen, and stays.

Test: `tests/e2e/empty.spec.ts` (new) with a fresh bible (`bible.create` through the helper, no seed): "EX-8 every empty screen says what is missing and offers its one action" walks the rail and the App menu screens and asserts, for each site above, the sentence and the button's name, and that the button adds the thing (one or two sites exercised end to end: a question and a part). `tests/unit/empty-copy.test.ts`: every string matching `/^No .* yet\.?$/` or `/^Nothing .* yet\.?$/` in `src/renderer/src` ends with a full stop and contains no "click", "press", "type", "use" or "to add" (the `IP-19` instruction words).

## B. Leftovers from the wave 1 reviews

1. **EX-9 read-only reason.** `Editable` has no hook for a read-only value's reason; today `reason` only becomes a `title`. Add `readOnlyReason?: string` to `Editable` (`editable/Editable.tsx`, `editable.css`): a read-only value is plain text, and where its hover would show the underline it shows the reason in `caption` `--ink-3` instead (`DESIGN.md` States). Use it on the derived chapter number where the Outline or the chapter page shows it ("Numbered by its place in the book") and on the inherited scene year in the Outline's gutter ("Inherited from the scene above") if that value is read-only there; if the inherited year is editable by design (`SM-5`: typing a year sets it), leave it and say so. Test: `tests/e2e/editable.spec.ts` "EX-9 a read-only value shows its reason where the underline would be".
2. **Shelf leftovers.** The chooser's open card now wears `accent-soft` with the room line in `--ink-3` on it; DESIGN promises 4.5:1 for `ink-3` only on `bg` and `surface`. Measure it in all six themes; where it fails, set the room line on the open card in `--ink-2`. The old `kbd` rule left `theme.css` already (architect). `tokens.json` says the shelf name is `display-lg` in a usage note while SPEC and DESIGN say `display-xl`: correct the note (it is a note, not a value; the DS-1 test reads values).
3. **The Look up select** on the words screen hides the `syllables` kind (`a60-words` did this; confirm).
4. **The Sound table and the poetry line numbers.** After the merges, confirm no `ornament.css` rule widens to bare `.verse`, that `.sound-ms-text` never gains `.ms-text`, and that `td.sound-line` gets no `::before` (the words reviewer named these).
5. **Backstory drag row.** `tests/e2e/backstory.spec.ts` "IP-4 A50 in the person view Escape during a marker or lifespan drag calls the drag off and stays in the view; the next Escape leaves" fails under load on this Mac (it failed on `main` 514f02a too, 2 of 2 reruns, with five Playwright runs going at once; A59's record calls it a load flake). Run it alone on an idle machine, three times. If it still fails, find the cause in the drag code or the row and fix it; if it passes, say so and leave it.
6. **The phone on Chromium.** Three phone rows fail on Chromium and pass on WebKit, which cannot start on this Mac (`phone-world` PH-34 about line 416, `phone-more` PH-34 about line 378, `phone-tree` PH-33/PH-35 about line 359); `a60-chips` showed they fail the same way without its change. Confirm on the merged branch and list them; do not fix what is a WebKit-only assertion.
7. **Sitting counts and phone answers.** Steps claimed from the phone's answers (`questionCommand`) get `at` when the desk claims them and count in the desk's sitting, so a bible with phone answers waiting writes a note within two seconds of opening. Leave those steps out of the counts (`sittingCounts` skips a step marked `fromPhone`, or the claim sets no `touched`), with a unit row.
8. **The EX-9 press row under load.** `tests/e2e/ornament.spec.ts` "EX-9 a disabled button keeps its colour at 45% and a pressed button darkens by color-mix" failed once in a six-file parallel run on the merged branch and passes alone. Make the press check robust (wait for the `:active` background to differ with `expect.poll`, rather than reading it once after `mouse.down`), so the full run never trips on it.
9. **The journey.** `tests/journey/journey.spec.ts`: rows that read the chooser list, the rail items, the glossary under Cultural data, the Changes popover or the kbd text follow the new screens (cards, icons before labels, Your words, This sitting). Typecheck only (`npx tsc -p tsconfig.e2e.json --noEmit`); never run the journey (it takes the screen).

## C. The suite

Every e2e spec file once (`npx electron-vite build && npx playwright test`), the full unit and integration suites, `tests/web/*.spec.ts` on Chromium (WebKit cannot start here; say so per file). Report each file's last line. A failure that is not yours goes in the report with the cause as far as you can read it; a failure that is yours is fixed.

## D. The six-theme review (EX-11)

With a throwaway hidden spec (delete it after), screenshot every desk screen in all six themes (Desk with its chips and the Last sitting line, Characters with a person open, Family tree, Outline, World events, Backstory, Continuity with the manuscript pane, Questions, Cultural data, the words screen's three tabs, Settings with the Shortcuts group, Lists, the Story time dialog, the capture slip with a Character chip, the lectern, This sitting, the chooser with two bibles of different imprints, the switcher) and the phone's screens in both themes, into `docs/design/review/a60/<screen>-<theme>.png` (PNG under 300 KB each, 1200 wide), commit them, and list in your report every place you see a greyed label, a literal colour, a size off the scale, an em dash, an instruction sentence, text below 4.5:1, an ornament over text, or two ages for one person on one screen. Fix what is yours; list the rest.

## Report

As `A60-common.md`, plus the per-file e2e and web last lines (C), the review list (D), and for each item of B what you did.
