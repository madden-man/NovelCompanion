/**
 * A61 (MU-1, MU-2, MU-5): every plain line the music tie-in shows, in
 * FlowState's words where SPEC 5.31 quotes them (`src/ui/music/state.ts`).
 * One line under the row, never a dialog; no instruction sentence beyond the
 * ones FlowState says.
 */

// MU-1 the account

export const CONNECT_SPOTIFY = 'Connect Spotify';
export const DISCONNECT = 'Disconnect';
export const connectedAs = (name: string): string => `Connected as ${name}`;

export const DECLINED_LINE = 'Not connected: the sign-in was declined';
export const REFUSED_LINE = 'Not connected: Spotify refused the sign-in';
export const EXPIRED_LINE = 'Spotify ended the session: connect again';
export const noReturnLine = (redirect: string): string =>
  `Spotify did not send you back: add ${redirect} to the app's redirect URIs`;
/** A second Connect while a sign-in waits for its return. */
export const BUSY_LINE = 'A sign-in is already under way';
export const portInUseLine = (port: number): string =>
  `Port ${port} is in use; close what holds it and try again`;
/** The host has no system browser to open Spotify's page in. */
export const NO_BROWSER_LINE = 'Spotify opens only from the desktop app';
/** The loopback server could not start for another reason. */
export const NO_SIGN_IN_LINE = 'The sign-in could not start on this Mac';
/** A call made with no account (FlowState's words). */
export const NOT_CONNECTED_LINE = 'Connect Spotify in Settings';

/** The words of the small page the browser shows after the loopback return. */
export const PAGE_CONNECTED = 'Connected. You can close this tab.';
export const PAGE_DECLINED = 'Not connected: the sign-in was declined.';
export const PAGE_REFUSED = 'Not connected: Spotify refused the sign-in.';

/** How a sign-in, or the session, came out (`music.changed`). */
export type MusicOutcome =
  'connected' | 'declined' | 'refused' | 'no-return' | 'expired' | 'disconnected';

/** The one plain line for an outcome, or '' when there is nothing to say. */
export function outcomeLine(outcome: MusicOutcome | null, redirect: string): string {
  switch (outcome) {
    case 'declined':
      return DECLINED_LINE;
    case 'refused':
      return REFUSED_LINE;
    case 'no-return':
      return noReturnLine(redirect);
    case 'expired':
      return EXPIRED_LINE;
    default:
      return '';
  }
}

// MU-2 the playlists

export const READING_YOUR_PLAYLISTS = 'reading your playlists';
export const readingLine = (name: string): string => `reading ${name}`;
export const NO_CONNECTION_LINE = 'No connection to Spotify';
export const SLOW_LINE = 'Spotify took too long to answer';
export const UNREADABLE_LINE = 'The app could not read what Spotify sent back';
export const handOverLine = (what: string): string => `Spotify did not hand over ${what}`;
/** What `handOverLine` names when the list or the whole read was refused. */
export const YOUR_PLAYLISTS = 'your playlists';
/** Under the Playlists list in Settings: the list, then every ticked playlist. */
export const READ_AGAIN = 'Read again';
export const THE_PLAYLISTS = 'the playlists';

/** "Spotify asks for a pause, about 4 minutes", from its Retry-After in seconds. */
export function pauseLine(seconds = 60): string {
  const m = Math.max(1, Math.round(seconds / 60));
  if (m >= 90) return `Spotify asks for a pause, about ${Math.round(m / 60)} hours`;
  return `Spotify asks for a pause, about ${m === 1 ? 'a minute' : `${m} minutes`}`;
}

// MU-4 and MU-7 the empty states

export const NO_PLAYLISTS_CHOSEN = 'No playlists chosen yet.';
export const NO_CHAPTER_HEARD = 'No chapter has heard it yet.';
/** The grid's empty shelf (EX-8): a fact, never how. */
export const NOTHING_READ = 'Nothing read for this playlist yet.';

// MU-5 a cover plays

export const OPENING_SPOTIFY = 'Opening Spotify';
export const OPEN_SPOTIFY_MAC = 'Open Spotify on this Mac, then click again';
export const OPENING_SPOTIFY_PHONE = 'Opening Spotify: come back and it plays';
export const OPEN_SPOTIFY_PHONE = 'Open Spotify on the phone, then tap again';
export const NOT_FOUND_LINE = 'Spotify would not start that song: Read again in Settings';
export const NOT_PREMIUM_LINE = 'Playing from here needs Spotify Premium';
/** A shelf row with neither a song uri nor a place. */
export const NO_SONG_LINE = 'Read again in Settings, then click';
/** The phone reads no playlist: the read is the Mac's. */
export const NO_SONG_LINE_PHONE = 'Read again in Settings on the Mac, then tap';
export const NO_ANSWER_LINE = 'Spotify did not answer';
/** A Web API refusal outside a play (the play says `refusalLine`). */
export const SPOTIFY_REFUSED_LINE = 'Spotify refused the request';
/**
 * MU-5 quotes this line with Spotify's status, so the reason can be read off the screen
 * (FlowState). It travels as `music.play`'s note on the `refused` result, never thrown: the NF-3
 * mapper would read the bracketed status as raw (exempted by name in tests/unit/errors.test.ts).
 */
export const refusalLine = (status: number): string => `Spotify did not play it (${status})`;
