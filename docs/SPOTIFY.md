# Spotify in Novel Companion: setup

How "click a cover, it plays" works, what Tommy sets once in the Spotify dashboard, and what is shared with FlowState. Companion to `docs/MUSIC-2026-12-06.md` (the plan) and SPEC section 5.31. The code: `src/main/music/` (the Web API calls, the sign-in, the reads, the covers), `src/shared/domain/music/` (the pure parts), `src/renderer/src/workspace/music/` (the Music control, the popover, the Settings group), `src/web/music.ts` (the phone's sign-in).

## One Spotify app, shared with FlowState

Novel Companion signs in through FlowState's Spotify app (client id `a4ee189148b042dc8bfda38b9aed4cd2`, Tommy, 2026-11-07). A client id is public by design; PKCE needs nothing else, so no secret exists anywhere. The id is one constant in `src/shared/domain/music/spotify.ts`; a separate app is a one-line change.

## One-time steps in the Spotify dashboard (Tommy)

In the FlowState app at https://developer.spotify.com/dashboard, under Redirect URIs, add:

1. **The phone site's origin with a trailing slash**, exactly as the browser shows it (for example `https://<the site>.netlify.app/`). The phone sends exactly that.
2. **`http://127.0.0.1:8471/spotify`** for the Mac app. Spotify takes loopback addresses with their exact port; the app listens on 8471 only while a sign-in is under way.

Development mode: only the owner and listed accounts can sign in; Tommy is the owner. Playing needs Spotify Premium on the signed-in account; without it Settings still connects and the grids still draw, but a clicked cover says "Playing from here needs Spotify Premium".

## Connecting

**On the Mac (Settings, Music, Connect Spotify, or Music in the top bar while unconnected).** The app starts a small server on `127.0.0.1:8471`, opens Spotify's sign-in page in the browser, and waits up to five minutes. Spotify sends the browser back to the loopback address with the code; the page there says "Connected. You can close this tab." and the app reads "Connected as …". If Spotify refuses the address (not registered), its own error page shows and nothing comes back; after five minutes Settings says "Spotify did not send you back: add http://127.0.0.1:8471/spotify to the app's redirect URIs".

**On the phone (Music under More, or Settings).** As FlowState: the phone leaves for Spotify's page and comes back to the site's root with `?code=`; the app reads it on load, cleans the address and finishes the sign-in through the function. Spotify's redirect must be the site's exact origin with the slash.

**One account for both.** The tokens and the account name are kept in the app's own database (`novel_companion`, the `music_account` document), so connecting on the Mac connects the phone too, and Disconnect on either side disconnects both. The access token is refreshed before it runs out and once more on a 401, one refresh at a time on each side; Spotify rotates the refresh token, so a refresh refused with `invalid_grant` reads the account again first and uses what the other side stored. Only when nothing newer is there does the app disconnect and say "Spotify ended the session: connect again".

## Scopes

```
user-modify-playback-state   start an album
user-read-playback-state     know which device is active
user-read-currently-playing  the now-playing poll that a chapter remembers
playlist-read-private        /me/playlists, and a private playlist's items
```

## Playlists (Mac only)

Chosen and read in Settings, Music, Playlists. The list is `/me/playlists` (50 a page, every page), only playlists the signed-in account owns, in Spotify's order. The four named playlists (For the Poems and the Prose, master (ii), staging, candidate) are ticked once the first time a list holds them. Ticking one reads it at once (the quiet line says "reading master (ii)"); unticking keeps its covers. Read again reads the list and then the ticked playlists, skipping any whose `snapshot_id` has not moved. Playlists are read one after another; a 429 stops the read and the line says "Spotify asks for a pause, about 4 minutes" from `Retry-After`; nothing asks again by itself. The phone shows what the Mac read.

## Covers

One cover per album, 300px, kept on the Mac under the app's data folder (`covers/`) for 30 days, then fetched once more when its tile is next in view. The phone keeps a cover it has shown in its read store. The renderer never fetches: covers arrive as data urls from main or from the function.

## Playing

A click plays the playlist from the album's first song on the Mac's own Spotify (the Computer device named like this Mac, else any Computer, else the active device), then turns shuffle off so the albums run in order. Spotify not running is opened (`spotify:playlist:…`) and the click plays once its device appears, within twelve seconds; past that the line says "Open Spotify on this Mac, then click again". On the phone the play goes to the phone's Spotify (the Smartphone named an iPhone), and Spotify not running is opened with "Opening Spotify: come back and it plays". A song Spotify will not start by uri is played by its place in the playlist; a 5xx from the player waits 0.9 s, looks at what is playing, and plays by place if the click did not land. Every other refusal is one plain line with Spotify's status.

## A chapter remembers its album

While a bible is open, in front and connected, what is playing is read every 20 s. The first album heard while a chapter is picked in Writing is written onto that chapter once (the bible's `meta` document `music`) and never changes. The small cover beside Music shows it; click it for Chapters with this album.

## Local test

```
npm run dev
```

The sign-in works from the dev build as from the installed app (the loopback address is the same). Tests never reach Spotify: `test.music` sets a fake Spotify in the main process, and the loopback's address and state under test come from the `__ncMusicSeam` on `globalThis`.
