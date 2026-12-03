# A59 shell: the room, the rail's vocabulary, the Desk first, the thread, This sitting

Branch `a59-shell`, worktree `.claude/worktrees/a59-shell`, off `a59-imprints` (wave 0 merged: `theme.css` has the tokens, `src/shared/imprints.ts` has `railName`, `appearance.ts` has `useImprint`). Read `docs/briefs/A59-common.md` first. Criteria: DS-4, DS-5, DS-7 (the status bar half), DS-9 (the Desk first and on open), DS-16.

## DS-4 the room

In `app.css` (the `.ws-frame`, `.app-head`, body padding and status rules) and `shell.css`: remove the frame's border, radius, shadow and the window padding around it, so the app fills the window edge to edge; the rail is 200px of `--surface-2` with a 1px `--line` on its right; the top bar is `--space-7` tall on `--surface` with a `--line` below (its contents are `a59-dial`'s, leave `TopBar.tsx` alone); the status bar is one row on `--surface-2` with a `--line` above, `label` size, `--ink-2`, with its right side holding Undo, Redo, This sitting (below), Ask Claude and Add as quiet `.btn.small` buttons. The app header with the bible name switcher stays as a row above the top bar on `--bg`, title in `display-lg`. Phone rules (`:root[data-phone]`) are not yours: scope every change to the desk frame and check the phone build still lays out as before (`npm run build:web`, open it in Chromium at 390px in your head only if quick; the PH specs are the proof and `a59-pages` does not run them, so run `tests/web/phone-shell.spec.ts` once at the end, under an e2e slot, on Chromium only if WebKit is missing).

## DS-5 the rail wears the imprint

In `Workspace.tsx`: the rail buttons take their labels from `railName(screen, imprint, plainNames)` (`useImprint()`), with a new first item Desk (`view.kind === 'relevant'`); the order and test ids stay (`rail`, `rail-main`, and the buttons' `aria-current`). The app opens a bible on the Desk: the initial `view` state is `{ kind: 'relevant' }`. "Continuity checker" becomes "Continuity". The screen title of each renamed screen follows the rail name: pass the name into the screens that print their own heading (`TreeView`, `TimelineView`, `BackstoryView`, `CulturalDataView`, `WritingToolsScreen`, `QuestionsView`, `ContinuityView`) as a `title` prop with the saga name as the default, fewest lines in each, listed. Update `tests/e2e/helpers.ts` where it finds rail items by text (`getByRole('button', { name: 'Characters' })` style): add a helper that resolves a screen's current name through the same table, so other builders' specs keep passing in saga and the spec rows you add for fantasy and poetry pass too.

e2e, `tests/e2e/app.spec.ts`: `DS-5 the rail wears the fantasy vocabulary and Plain names puts the saga names back` (switch the imprint through Settings, assert the rail text, toggle Plain names); `DS-9 a bible opens on the Desk` (the first screen after open is the desk, `aria-current` on Desk).

## DS-7 the status bar half

Render `<UndoControls />` (already in `workspace/undoControls.tsx`, test ids `top-undo`, `top-redo`, `top-changes`, popover `changes-popover`, list `undo-history`) in the status bar's right group and delete the `<UndoControls />` line from `TopBar.tsx` (that one line; `a59-dial` deletes the same line, so the merge is clean). Retitle the popover's eyebrow "This sitting, newest first" and its button "This sitting"; keep the ids. Add the Edit menu in `src/main/host/electron.ts`: `Menu.setApplicationMenu` with the app, Edit (Undo Cmd Z, Redo Shift Cmd Z, then the roles cut, copy, paste, select all), View and Window menus; Undo and Redo send the events `app.undo` and `app.redo` to the window (add them to the events in `src/shared/ipc.ts`, fewest lines, listed), and `UndoProvider` (in `undo.tsx`, two lines) runs `undo()` or `redo()` on them, through the same paths the keyboard uses, so `PH-11`'s refusal still shows in the status bar. The keydown handlers that catch Cmd Z today stay; the menu is a second way in, and both must not fire twice for one press (check: Electron's accelerator fires the menu item and the renderer sees no keydown for an accelerator it took; verify in the e2e row below).

e2e, `tests/e2e/keyboard.spec.ts`: `DS-7 Undo and Redo on the status bar and in the Edit menu undo one step each, never two` (make a change, Cmd Z once, assert one step undone; click the status bar Undo for another).

## DS-16 the thread

A 3px left edge in the person's first family colour (the family's `color` hex, from the read model as the tree and Backstory already read it; none: no thread) on: each row of the Characters list (`views.tsx` `EntryList`, characters only), each card on the tree (`tree/TreeView.tsx`, the card's left edge, where the family colour already fills or outlines; keep the existing key), each person's row in the Story time dialog (`timeline/StoryTimeDialog.tsx`: the row's left edge, the one change you make there). Text is never set in the family colour. One shared class in `shell.css` (`.thread` with `--thread` set inline) that `a59-desk` and `a59-grids` reuse: name it in your report.

## What you do not do

No dial, no ribbon (`a59-dial`), no desk content (`a59-desk`), no grid axis (`a59-grids`), no field or card styling (`a59-pages`). Do not touch `theme.css`. In `Workspace.tsx` keep every other builder's lines as they are.
