# A60 ornament: the ornament layer and the states

Branch `a60-ornament`, worktree `.claude/worktrees/a60-ornament`, off `a60-experience` with wave 0 merged. Read `docs/briefs/A60-common.md` first, then `docs/design/DESIGN.md` Imprints, Surfaces, States and Motion to the letter. Criteria: `EX-5`, `EX-9` (press, disabled, read-only; the counting number is `a60-chips`).

You own stylesheets only, plus one new file: `src/renderer/src/ornament.css` (new, imported once from `src/renderer/src/main.tsx` or wherever `app.css` is imported: one line, listed), `workspace/sessions/relevant.css`, `workspace/sessions/alignment.css`, `workspace/sessions/lectern.css`, `workspace/richText/richText.css`, the button, chip and row rules in `app.css` and `workspace/shell.css` (fewest lines). No `.tsx` changes except a class name where a CSS hook is missing (listed). Tests: a new `tests/e2e/ornament.spec.ts`, and `tests/unit/contrast.test.ts` only if it reads your new rules wrongly (say why).

## What to build (EX-5)

Every rule under `:root[data-imprint='…']`, in `--ornament`, one `::before` (or `::after`) per place, `pointer-events: none`, never over text, and inside `@media (prefers-contrast: more)` every ornament is `display: none`. Screens are the `.ws-wide`, `.ws-wide-area` and desk roots; find the one class that each screen's title row carries (the `display-lg` title; `app.css` line about 100 and `shell.css` line about 52 say where) and hook there.

- **Family saga**: a 1px rule in `--ornament` under every section heading set in `heading` (`.heading` and the `h3`/`h4` the panels use), `space-2` below the text, full width of the heading's box. Not under screen titles.
- **Fantasy**: under every screen title (`display-lg`) a double hairline (two 1px lines `space-1` apart) with a lozenge (a rotated 6px square) at the centre, in `--ornament`; the first letter of a screen title one size up (`display-xl`'s size) as a drop initial through `::first-letter`, in the same face and colour, never more than one size.
- **Poetry**: an asterism (⁂, `U+2042`) centred between the desk's sections (`.rel-sec` siblings on the desk, and the lectern's sections), in `--ornament` at `body` size, `space-4` of room above and below; on every `verse` box (the manuscript pane in `alignment.css`, `.rich-text-input` in `richText.css`, the lectern's verse blocks) a left margin of `space-7` holding hanging line numbers in `--ink-3` `caption`, one per block child (`counter-reset` on the box, `counter-increment` and a `::before` on each block: `p`, `li`, `h1` to `h4`, `blockquote` inside the rich text; each manuscript line in the Continuity pane), the number right-aligned in the margin. The box's measure stays 62ch of text; the margin is added outside the text column, inside the box. The scene outline keeps its own scene numbers (no doubling: exclude `.outline` text if it uses `verse`).
- **Stand as built**: the photo corners (DS-9) and the compass rose (DS-11); do not touch them.

## What to build (EX-9)

- **Press**: `:active` on `.btn`, `.chip` that is a control, menu rows and rail items: `background: color-mix(in oklab, var(--ink) 6%, <the resting fill>)` in light; the dark blocks (`:root:not([data-theme='light'])` under the dark preference, and `:root[data-theme='dark']`) use `color-mix(in oklab, var(--surface) 6%, <the resting fill>)` so a dark fill lightens. Write it once as a utility if the cascade allows.
- **Disabled**: every `:disabled` and `[aria-disabled='true']` control is `opacity: 0.45` with no colour change and `cursor: default`; remove any rule that greys a disabled control's text or fill instead.
- **Read-only**: a value that cannot be edited shows its reason in `caption` where the Editable's hover underline would be (the manuscript lock does this already; find any other read-only value, such as the derived chapter number or an inherited year, and give it the same treatment through the Editable's `readOnlyReason` if it has one; if the component lacks the hook, say so and leave it to the report).
- **Reduced motion**: anything you animate switches under `prefers-reduced-motion: reduce`.

## Tests

`tests/e2e/ornament.spec.ts` (new; set the imprint through Settings, Appearance as `settings.spec.ts`'s DS-3 row does, or seed it with `settings.set`):
- "EX-5 poetry draws line numbers in the margin of the manuscript pane and the rich text boxes" (computed `::before` content of the second block is "2"; the text column is still at most 62ch).
- "EX-5 poetry puts an asterism between the desk's sections" (computed content of the separator is "⁂").
- "EX-5 fantasy rules the screen title and sets the drop initial one size up; saga rules the section headings" (computed styles).
- "EX-5 under prefers-contrast more no ornament shows" (`page.emulateMedia({ forcedColors: 'none', contrast: 'more' })`; every `::before` content is `none`).
- "EX-9 a disabled button keeps its colour at 45% and a pressed button darkens by color-mix" (computed `opacity` 0.45 and unchanged `color`; `:active` checked through `page.mouse.down` and a computed background that differs from rest).

Run `ornament.spec.ts`, `session.spec.ts`, `continuity.spec.ts`, `richtext.spec.ts`, `plot.spec.ts` after `npx electron-vite build`; then look at the desk, Continuity, a character page, the lectern and the Outline in all six themes (the hidden screenshot approach the A59 finish used; delete the throwaway spec) and list what you saw.
