# A61 review: Music in six themes and the phone's two (MU-11)

Made 2026-12-06 on branch `a61-finish` from the hidden desk app (1200 by 800, the fake Spotify set through `test.music` with two playlists, the poems with twelve albums, the account connected through the loopback seam) and the phone build on Chromium at iPhone 15 size (393 by 852 at 2x, through `tests/web/server.ts` with `NOVEL_COMPANION_TEST_MUSIC`, the shelves seeded as `phone-music.spec.ts` seeds them). Covers are the fake's 1x1 PNG, a half-transparent blue, so every cover reads as a blue square over `surface-2`; the chrome is what is reviewed. The shots and the automated pass came from a one-off Playwright file kept out of the repository.

## Shots

- `music-list-saga-light.png`: the popover on the list of chosen playlists: the poems (twelve albums) and master (ii), each a strip of six covers, the poems marked with the small cover of what plays; saga, light.
- `music-list-saga-dark.png`: the popover on the list of chosen playlists: the poems (twelve albums) and master (ii), each a strip of six covers, the poems marked with the small cover of what plays; saga, dark.
- `music-list-fantasy-light.png`: the popover on the list of chosen playlists: the poems (twelve albums) and master (ii), each a strip of six covers, the poems marked with the small cover of what plays; fantasy, light.
- `music-list-fantasy-dark.png`: the popover on the list of chosen playlists: the poems (twelve albums) and master (ii), each a strip of six covers, the poems marked with the small cover of what plays; fantasy, dark.
- `music-list-poetry-light.png`: the popover on the list of chosen playlists: the poems (twelve albums) and master (ii), each a strip of six covers, the poems marked with the small cover of what plays; poetry, light.
- `music-list-poetry-dark.png`: the popover on the list of chosen playlists: the poems (twelve albums) and master (ii), each a strip of six covers, the poems marked with the small cover of what plays; poetry, dark.
- `music-grid-saga-light.png`: the popover on the poems grid at four columns, the third album playing: the accent ring and, by the keyboard, the focus ring 5px out; saga, light.
- `music-grid-saga-dark.png`: the popover on the poems grid at four columns, the third album playing: the accent ring and, by the keyboard, the focus ring 5px out; saga, dark.
- `music-grid-fantasy-light.png`: the popover on the poems grid at four columns, the third album playing: the accent ring and, by the keyboard, the focus ring 5px out; fantasy, light.
- `music-grid-fantasy-dark.png`: the popover on the poems grid at four columns, the third album playing: the accent ring and, by the keyboard, the focus ring 5px out; fantasy, dark.
- `music-grid-poetry-light.png`: the popover on the poems grid at four columns, the third album playing: the accent ring and, by the keyboard, the focus ring 5px out; poetry, light.
- `music-grid-poetry-dark.png`: the popover on the poems grid at four columns, the third album playing: the accent ring and, by the keyboard, the focus ring 5px out; poetry, dark.
- `album-chapters-saga-light.png`: Chapters with this album from the small cover: Album p2 and its artist in ink-2, Chapter 1 listed; saga, light.
- `album-chapters-saga-dark.png`: Chapters with this album from the small cover: Album p2 and its artist in ink-2, Chapter 1 listed; saga, dark.
- `album-chapters-fantasy-light.png`: Chapters with this album from the small cover: Album p2 and its artist in ink-2, Chapter 1 listed; fantasy, light.
- `album-chapters-fantasy-dark.png`: Chapters with this album from the small cover: Album p2 and its artist in ink-2, Chapter 1 listed; fantasy, dark.
- `album-chapters-poetry-light.png`: Chapters with this album from the small cover: Album p2 and its artist in ink-2, Chapter 1 listed; poetry, light.
- `album-chapters-poetry-dark.png`: Chapters with this album from the small cover: Album p2 and its artist in ink-2, Chapter 1 listed; poetry, dark.
- `settings-music-saga-light.png`: Settings, Music connected: Connected as Tommy, Disconnect, the two playlists ticked, Read again; saga, light.
- `settings-music-saga-dark.png`: Settings, Music connected: Connected as Tommy, Disconnect, the two playlists ticked, Read again; saga, dark.
- `settings-music-fantasy-light.png`: Settings, Music connected: Connected as Tommy, Disconnect, the two playlists ticked, Read again; fantasy, light.
- `settings-music-fantasy-dark.png`: Settings, Music connected: Connected as Tommy, Disconnect, the two playlists ticked, Read again; fantasy, dark.
- `settings-music-poetry-light.png`: Settings, Music connected: Connected as Tommy, Disconnect, the two playlists ticked, Read again; poetry, light.
- `settings-music-poetry-dark.png`: Settings, Music connected: Connected as Tommy, Disconnect, the two playlists ticked, Read again; poetry, dark.
- `settings-music-unconnected-saga-light.png`: Settings, Music unconnected: the Spotify row with Connect Spotify; saga, light.
- `settings-music-unconnected-saga-dark.png`: Settings, Music unconnected: the Spotify row with Connect Spotify; saga, dark.
- `settings-music-unconnected-fantasy-light.png`: Settings, Music unconnected: the Spotify row with Connect Spotify; fantasy, light.
- `settings-music-unconnected-fantasy-dark.png`: Settings, Music unconnected: the Spotify row with Connect Spotify; fantasy, dark.
- `settings-music-unconnected-poetry-light.png`: Settings, Music unconnected: the Spotify row with Connect Spotify; poetry, light.
- `settings-music-unconnected-poetry-dark.png`: Settings, Music unconnected: the Spotify row with Connect Spotify; poetry, dark.
- `desk-cover-saga-light.png`: the Desk: the chapter's album beside the bookmark sentence (32px) and the small cover beside Music (24px); saga, light.
- `desk-cover-saga-dark.png`: the Desk: the chapter's album beside the bookmark sentence (32px) and the small cover beside Music (24px); saga, dark.
- `desk-cover-fantasy-light.png`: the Desk: the chapter's album beside the bookmark sentence (32px) and the small cover beside Music (24px); fantasy, light.
- `desk-cover-fantasy-dark.png`: the Desk: the chapter's album beside the bookmark sentence (32px) and the small cover beside Music (24px); fantasy, dark.
- `desk-cover-poetry-light.png`: the Desk: the chapter's album beside the bookmark sentence (32px) and the small cover beside Music (24px); poetry, light.
- `desk-cover-poetry-dark.png`: the Desk: the chapter's album beside the bookmark sentence (32px) and the small cover beside Music (24px); poetry, dark.
- `phone-music-list-light.png`: the Music sheet on the list at iPhone 15 size; light.
- `phone-music-list-dark.png`: the Music sheet on the list at iPhone 15 size; dark.
- `phone-music-grid-light.png`: the sheet on the poems grid at three columns, the ring on the playing album; light.
- `phone-music-grid-dark.png`: the sheet on the poems grid at three columns, the ring on the playing album; dark.
- `phone-music-unconnected-light.png`: the sheet unconnected: the Spotify row with Connect Spotify; light.
- `phone-music-unconnected-dark.png`: the sheet unconnected: the Spotify row with Connect Spotify; dark.
- `phone-settings-spotify-light.png`: the phone's Settings, Music: the Spotify row, no Playlists list; light.
- `phone-settings-spotify-dark.png`: the phone's Settings, Music: the Spotify row, no Playlists list; dark.

## The automated pass

Over the DOM of each shot's Music parts (the popover, the sheet, the Settings group, the control and the desk's cover) and over the pixels of the grid shots:

- No label (heading, label, button, title) in `ink-3`: none found in any shot.
- No literal colour: none in `music.css`, `phoneMusic.css` or an inline style.
- Sizes: every desk font size is one of the scale's; see the two notes below.
- No em dash in any shot's text, nor in any file A61 touched.
- No instruction sentence (the IP-19 pattern the phone specs use): none.
- Contrast: every text on what is painted under it at 4.5:1 or more, in all 44 shots.
- Covers at opacity 1 (with every ancestor) in all six themes and both phone themes.
- The ring and the focus ring on the playing tile: the ring's stroke is `accent`, the focus outline is 2px `focus` at 5px, and a row of pixels out from the tile's edge reads the accent ring, a gap, then the focus ring, in all six themes.

## Findings

- The phone sheet drew the unconnected Spotify row as a centred column: the sheet is no page of More, so the app's narrow-window rule (`app.css`, `.row` under 400px) stacked it and `.music-row` centred it. Fixed in `phoneMusic.css`: under the sheet the row stays a row that wraps, as Settings on the phone draws it; row "MU-8 MU-11 unconnected, the sheet holds the Spotify row as one row, as Settings on the phone draws it".
- Two plain lines lived outside `lines.ts`: "Read again" (written into `MusicSettings.tsx`) and "Nothing read for this playlist yet." (`logic.ts`). Fixed: `READ_AGAIN` and `NOTHING_READ` in `src/shared/domain/music/lines.ts`; `logic.ts` re-exports `NOTHING_READ`.
- The first Settings shots cut the Music heading off at the top. A shot fault, not the app's: the one-off now scrolls the group into view with a margin.
- Note, no change: on the desk every `btn small` (Music, Playlists, Connect Spotify, Disconnect, Read again, and Desk beside them) is 12px, a scale size, on an inherited 22px line; the rule is `theme.css` `.btn.small`, which A61 does not edit.
- Note, no change: on the phone the sheet title (21.6px), the small buttons (15.2px) and the Settings headings (17.6px, 16px) come from the phone shell's own rem sizes (`phone.css` `.ph-frame h2` and `.ph-frame .btn.small`, `phoneMore.css` panel headings), the same on every phone screen; no music rule sets them.
- Note, no change: the chapter's time ribbon shows in the popover's rounded top-right corner. The popover is above it (z-index 40 over 5; a hit test at the overlap answers the popover); the ribbon hangs 6px from the bar's edge and the popover is right-aligned to Music (MU-4), so the corner's curve leaves the ribbon's top in view.
