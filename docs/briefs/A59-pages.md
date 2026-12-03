# A59 pages: the Editable look, index cards, the capture slip, the quiet screens

Branch `a59-pages`, worktree `.claude/worktrees/a59-pages`, off `a59-imprints` (wave 0 merged). Read `docs/briefs/A59-common.md` first. Criteria: DS-12, DS-13, DS-14, and the quiet screens below. You own `workspace/editable/*`, `sessions/SessionsView.tsx`, `sessions/sessions.css`, the new `sessions/questions.css`, `capture.tsx`, `captureChips.tsx`, `capture.css`, `claude.css`, `housekeeping.css`, `settings.css`, `entries.css`, `culture.css`, `words.css`, `vocab.css`, `backups.css`, `notebook.css`, `editor.tsx` and `character.tsx` (class names only), `tests/e2e/editable.spec.ts`, `editing.spec.ts`, `capture.spec.ts`, and the questions rows of `knowledge.spec.ts`.

## DS-12 the Editable look

In `editable/editable.css` (and `Editable.tsx` only where a class is missing): at rest a stored value is text, no edge, no fill; on hover a 2px `--accent-soft` underline (`box-shadow: inset 0 -2px var(--accent-soft)`) and the text cursor, nothing else; open, `--surface-2` fill with a 1px `--line-strong` edge, `radius-sm`, the text's own font size and line height, padding that keeps the text where it was (negative margin equal to the padding); saved, a `--good` 8px dot and "Saved" in `caption` `--good-ink` beside the field for 1.4 seconds (fade 200ms); invalid, the `ED-10` explanation in `caption` `--critical-ink` under the field, the old value kept. Chips are `radius-pill`, `--surface-2`, 1px `--line`, `label` weight 600, their remove button a quiet 16px target. Labels (`.ed-label`, `legend.ed-label`, `label.field`) are `label` in `--ink-2`, never `--ink-3`. Rich text boxes (`richText.css` is not yours; set the class on the box from `editable/` or `editor.tsx`) read in `verse` at `max-width: 62ch`. Selects and the Add new row keep their behaviour.

e2e in `editable.spec.ts`: `DS-12 a field reads as text, underlines on hover, opens in place without moving its neighbours, and shows Saved for a moment` (measure the bounding box of the next sibling before and after opening: equal).

## DS-13 questions as index cards

`QuestionsView` in `SessionsView.tsx` with `questions.css`: a grid of cards (`repeat(auto-fill, minmax(260px, 1fr))`, gap `--space-3`), each `--surface`, 1px `--line`, `radius-md`, padding `--space-4`, ruled with `repeating-linear-gradient` lines of `--ornament` every 28px under the text (`background-origin: content-box`); the question in `verse` as an `Editable` (rich or text, as today); the About chips under it; "Decide" (`.btn.small`) opens the decision as an `Editable` field on the card and sets the state decided on save; a decided card wears a stamp "Decided" (uppercase `eyebrow`, 2px `--accent` outline, `radius-xs`, `--accent` text, rotated minus 2 degrees) at its top right and keeps its decision text visible with "Open again" to reverse; a filter row of two chips Open and Decided (both on by default) and "New question" (`.btn.primary`) in the title row; sort newest first. Every write is one undo step as today; `OQ-1` and the From the notebook ties (`A56`) keep working; the phone's questions page (`workspace/phone`) is not yours and must still render (check `npm run build:web` compiles; the PH specs are run by the architect).

e2e in `knowledge.spec.ts` (the questions rows): `DS-13 questions are index cards; Decide opens the decision on the card and the decided card wears its stamp and keeps the text`.

## DS-14 the capture slip

`capture.css` (and class names in `capture.tsx`): the box is a slip of `--surface`, `radius-md`, `--shadow-2`, over `--scrim`, 560px wide at most, padding `--space-5`; the title "Add to the bible" in `title`; the story time line in `caption` `--ink-2`; the field in `verse` on `--surface-2` with a `--line-strong` edge; the routing chips as `DS-12` chips with their kind dot; File it `.btn.primary` with its `<kbd>`. Behaviour (`CR-6` to `CR-10`, `A57`) unchanged; keep every `capture.spec.ts` row passing and add `DS-14 the capture slip opens over the scrim with the story time line and files as before`.

## The quiet screens

Settings, Lists, Backups, Trash, Review queue, Cultural data, Writing tools, the Claude panel, Notebook pages, the entry list and page: re-point their stylesheets (the files you own) at the new tokens and the type scale: screen titles `display-lg`, panel headings `heading`, labels `label` `--ink-2`, helper lines `caption` `--ink-3` only where they are timestamps or derived notes, buttons as `theme.css` draws them, panels `--surface` with 1px `--line` and `radius-md`, inputs on `--surface-2` with `--line-strong`. No layout changes, no copy changes, no literal colours, no sizes outside the scale. Where a rule in `app.css` belongs only to one of these screens you may move it into the screen's stylesheet (fewest lines, listed).

## What you do not do

No rail, no top bar, no desk, no grid, no tree. Do not touch `theme.css`, `Workspace.tsx`, `richText.css`, `relevant.css`, `shell.css`, `app.css` beyond deletions of rules you moved, or any phone file.
