# A61 finish: the review's leftovers, the six-theme review, the full suite

Branch `a61-finish`, worktree `.claude/worktrees/a61-finish`, off `a61-music` with the core, the desk and the phone merged. Read `docs/briefs/A61-common.md` first, then `A61-core.md`, `A61-desk.md` and `A61-phone.md` for what each package built. Criteria: `MU-11`, and every leftover below.

You own everything A61 touched, with the same rules: tokens only, FlowState's lines by constant, no em dash, no instruction, fewest lines in shared files, every existing test id kept. You do not edit `SPEC.md`, `PROGRESS.md`, `docs/ARCHITECTURE.md`, `docs/MUSIC-2026-12-06.md`.

## What to do

1. **The leftovers**, listed at the end of this brief (the architect fills them from the phone review and the full-suite run). Fix each at its cause; add the test row that would have caught it.
2. **MU-11, the review.** Screenshots under `docs/design/review/a61/`, each under 300 KB, named `<screen>-<imprint>-<theme>.png`: on the desk, with the fake seeded through `test.music` (two playlists, one with twelve albums, covers the 1x1 PNG so draw a visible placeholder: use the fake's `coverPng` as it is and accept blank squares, the point is the chrome) and the account connected through the seam, the popover on the list, the popover on a grid with the playing ring, Chapters with this album, the Settings Music group connected and unconnected, the desk with its small cover, in all six themes (`data-theme` light and dark, `data-imprint` saga, fantasy, poetry); on the phone (Chromium at iPhone 15 size through `tests/web/server.ts`), the Music sheet on the list, on a grid, unconnected, and the phone's Settings Spotify row, in both themes. Use the hidden app and the screenshot approach `docs/design/review/a60/` used (look at how its PNGs were made; `scripts/` or a one-off Playwright file under the scratchpad, never committed). Then an automated pass over the shots and the DOM: no label in `ink-3`, no literal colour, no size off the scale, no em dash, no instruction sentence, every `ink`/`ink-2` pair on its surface at 4.5:1, covers at opacity 1 in dark too, the ring and the focus ring both visible on the playing tile in every theme. Fix what you find at its cause. Write `docs/design/review/a61/README.md`: one line per shot and one line per finding with its fix.
3. **The full suite**: `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run test:integration`, `npm run test:e2e` (hidden), `npm run test:web` (Chromium `touch` rows; the `iphone` project cannot start here, report it), and `npx tsc -p tsconfig.e2e.json --noEmit` for the journey's types. Every failure is fixed at its cause or reported as a failure with the evidence; never loosened.
4. **The records' inputs**: in your report give the final suite counts per project, the list of screenshots, every finding of the review with its fix, and anything left open.

## Leftovers

(The architect fills this from the phone review and the full-suite run.)
