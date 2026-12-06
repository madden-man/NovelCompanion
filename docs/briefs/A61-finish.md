# A61 finish: the review's leftovers, the six-theme review, the full suite

Branch `a61-finish`, worktree `.claude/worktrees/a61-finish`, off `a61-music` with the core, the desk and the phone merged. Read `docs/briefs/A61-common.md` first, then `A61-core.md`, `A61-desk.md` and `A61-phone.md` for what each package built. Criteria: `MU-11`, and every leftover below.

You own everything A61 touched, with the same rules: tokens only, FlowState's lines by constant, no em dash, no instruction, fewest lines in shared files, every existing test id kept. You do not edit `SPEC.md`, `PROGRESS.md`, `docs/ARCHITECTURE.md`, `docs/MUSIC-2026-12-06.md`.

## What to do

1. **The leftovers**, listed at the end of this brief (the architect fills them from the phone review and the full-suite run). Fix each at its cause; add the test row that would have caught it.
2. **MU-11, the review.** Screenshots under `docs/design/review/a61/`, each under 300 KB, named `<screen>-<imprint>-<theme>.png`: on the desk, with the fake seeded through `test.music` (two playlists, one with twelve albums, covers the 1x1 PNG so draw a visible placeholder: use the fake's `coverPng` as it is and accept blank squares, the point is the chrome) and the account connected through the seam, the popover on the list, the popover on a grid with the playing ring, Chapters with this album, the Settings Music group connected and unconnected, the desk with its small cover, in all six themes (`data-theme` light and dark, `data-imprint` saga, fantasy, poetry); on the phone (Chromium at iPhone 15 size through `tests/web/server.ts`), the Music sheet on the list, on a grid, unconnected, and the phone's Settings Spotify row, in both themes. Use the hidden app and the screenshot approach `docs/design/review/a60/` used (look at how its PNGs were made; `scripts/` or a one-off Playwright file under the scratchpad, never committed). Then an automated pass over the shots and the DOM: no label in `ink-3`, no literal colour, no size off the scale, no em dash, no instruction sentence, every `ink`/`ink-2` pair on its surface at 4.5:1, covers at opacity 1 in dark too, the ring and the focus ring both visible on the playing tile in every theme. Fix what you find at its cause. Write `docs/design/review/a61/README.md`: one line per shot and one line per finding with its fix.
3. **The full suite**: `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run test:integration`, `npm run test:e2e` (hidden), `npm run test:web` (Chromium `touch` rows; the `iphone` project cannot start here, report it), and `npx tsc -p tsconfig.e2e.json --noEmit` for the journey's types. Every failure is fixed at its cause or reported as a failure with the evidence; never loosened.
4. **The records' inputs**: in your report give the final suite counts per project, the list of screenshots, every finding of the review with its fix, and anything left open.

## Leftovers

From the phone package's report and review (the phone builder did not own `workspace/music/*`):

1. `state.ts`: `music.status` on the function answers `redirect: null`, so the phone builds the no-return line itself (`connectNote: noReturnLine(origin + '/')`). Give the state a `setRedirect(redirect)` the phone calls at boot (or let `load` keep a redirect the phone gave when the server answers null), so `outcomeLine('no-return', redirect)` is the one path; then drop the phone's workaround in `src/web/music.ts`.
2. `state.ts` `play(..., again = true)` answering `no-device` with a null note sets `playNote` to null and the phone sets `OPEN_SPOTIFY_PHONE` afterwards; make the state set the phone's line itself when `again` is true and the note is null (the desk never reaches this path), and drop the phone's extra set.
3. The phone's `ChangesSheet` returns focus to a detached More row on close (the same flaw the Music sheet had); fix it the way the phone package fixed its own, if the phone package left it.
4. The function's play budget: a token refresh, the device list, the play, the 0.9 s wait and the look can sum past 10 s in the worst case (3 + 3 + 6 + 0.9 + 3). Make the budget one clock: give `playAlbum` on the function a deadline of 9 s from the request's start that every call's timeout is cut to, so the whole always answers inside Netlify's limit; unit row with injected clock.
5. `tests/unit/music-web.test.ts` imports the web module through a variable path with a hand-written interface (the node project has no DOM); if it still does after the phone's fix round, type the interface from the module's exports so it cannot drift.

From the full-suite run on `a61-music` after the phone merge (the architect appends here):
