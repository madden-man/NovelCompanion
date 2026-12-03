# A59 dial: the year dial and the ribbon

Branch `a59-dial`, worktree `.claude/worktrees/a59-dial`, off `a59-imprints` (wave 0 merged). Read `docs/briefs/A59-common.md` first. Criteria: DS-6, DS-8, DS-7 (the top bar half). You own `TopBar.tsx`, the new `workspace/YearDial.tsx`, `yearDial.css`, `ribbon.tsx`, `ribbon.css`, `tests/e2e/year.spec.ts` (the top bar rows) and `tests/unit/yearDial.test.ts`.

## DS-6 the dial

`YearDial.tsx` (the desk one; the phone's `phone/YearDial.tsx` stays untouched) replaces, in `TopBar.tsx`, the `Story year` label, the range slider (`top-year-slider`), the number box and the era button:

- The year in `display-xl` in `--time`, tabular numerals, a fixed width so the bar never shifts; STORY TIME beside it as a vertical `eyebrow` (`writing-mode: vertical-rl` turned upright); the era name beside the year in `body-strong` as the button that opens the year (keeps test id `top-open-year` and the Cmd T title).
- Pointer drag sideways changes the year by one for every six pixels (pointer capture; `touch-action: none`), the wheel by one per notch (`preventDefault` on the dial only), Left and Right by one and Shift plus them by ten (the year element is focusable, `role="spinbutton"` with `aria-valuenow`, `aria-valuemin`, `aria-valuemax` from `useYearBounds`), Enter or a click without a drag opens the typed year in place: an input of digits only (the `typedNumber` helper from `editable/model` as the phone dial uses it), test id `top-year`, commits on Enter or blur, never per keystroke, Escape reverts. Every change goes through `useStoryTime().setYear` as the slider did, so ages, the grids and the desk follow.
- The settle: on a committed change (typed, keyed, wheel, a Writing pick) the year translates 2px up and back over 320ms with `--settle`, which `yearDial.css` sets per imprint (`:root` saga `cubic-bezier(.2,.7,.2,1)`, `[data-imprint='fantasy']` `cubic-bezier(.3,1.4,.5,1)`, `[data-imprint='poetry']` `linear`); nothing moves during a drag; under `prefers-reduced-motion` no transition. Keep `useYearBounds` exported (the phone dial imports it from `TopBar`).
- The Writing select and the Relevant button stay as they are (the Relevant button is now titled Desk: rename its text to "Desk", keep `top-relevant`).

Unit test `tests/unit/yearDial.test.ts` for the pure part (export `yearFromDrag(startYear, dx)` and `stepYear(year, key, shift, bounds)` from `YearDial.tsx` or a sibling `yearDial.ts`). e2e rows in `year.spec.ts`: `DS-6 the dial drags, wheels, steps and types the year, and the era button opens the year` (replace the slider rows; keep every other row), checking the status bar's year after each.

## DS-8 the ribbon

`ribbon.tsx`: when `story.time.chapterId` is set, a 14px wide strip of `--time` hangs from the top bar's lower edge at its right (absolute inside the top bar, which becomes `position: relative`), 52px tall with a notched foot (`clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 82%, 0 100%)`), the chapter number in `--on-time` `eyebrow` turned upright inside it, `aria-label` "Writing chapter N", test id `ribbon`; it drops in over 200ms (height from 0) and leaves the same way; none when no chapter is picked. Rendered by `TopBar.tsx`. The grids' writing band is `a59-grids`'s.

e2e row in `year.spec.ts`: `DS-8 picking a chapter in Writing hangs the ribbon with its number, and clearing it takes the ribbon down`.

## DS-7 the top bar half

Delete the `<UndoControls />` line from `TopBar.tsx` and its import (`a59-shell` moves the component to the status bar and deletes the same line, so the merge is clean). Do not edit `undoControls.tsx`. The top bar then holds the dial, Writing and Desk only.

## What you do not do

No rail, no status bar, no desk content, no grid changes. Do not touch `theme.css`, `Workspace.tsx` or the phone dial.
