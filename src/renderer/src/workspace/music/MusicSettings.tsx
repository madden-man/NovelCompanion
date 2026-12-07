import { useEffect, useId } from 'react';
import {
  CONNECT_SPOTIFY,
  DISCONNECT,
  READ_AGAIN,
  connectedAs,
} from '../../../../shared/domain/music/lines';
import { useCapabilities } from '../../capabilities';
import { accountNote } from './logic';
import { choose, connect, disconnect, load, readAgain, redirectFor, useMusic } from './state';
import './music.css';

/**
 * A61 (MU-1): the Spotify row: Connect Spotify, or Connected as <name> with
 * Disconnect, and the one plain line under it, never a dialog. Settings
 * shows it, and so does Music while unconnected.
 */
export function SpotifyRow() {
  const s = useMusic();
  const connected = !!s.status?.connected;
  const note = accountNote(s.outcome, redirectFor(s), s.connectNote);
  return (
    <div className="stack tight music-spotify">
      <div className="row music-row">
        <h4>Spotify</h4>
        {connected ? (
          <>
            <span className="body music-account" data-testid="music-account">
              {connectedAs(s.status?.name ?? '')}
            </span>
            <button
              type="button"
              className="btn small"
              onClick={() => void disconnect()}
              data-testid="music-disconnect"
            >
              {DISCONNECT}
            </button>
          </>
        ) : (
          s.status && (
            <button
              type="button"
              className="btn small primary"
              onClick={() => void connect()}
              data-testid="music-connect"
            >
              {CONNECT_SPOTIFY}
            </button>
          )
        )}
      </div>
      <p
        className={`caption music-note${note.refusal ? ' refusal' : ''}`}
        role="status"
        data-testid="music-note"
      >
        {note.text}
      </p>
    </div>
  );
}

/**
 * A61 (MU-2, MU-9): Settings, Music, after Phone. The Spotify row, and,
 * connected on the Mac, every playlist the account owns with a checkbox, the
 * quiet reading line and Read again. No counts.
 */
export function MusicSettings() {
  const can = useCapabilities();
  const s = useMusic();
  const desk = can('music.choose');
  const headingId = useId();
  useEffect(() => {
    void load({ read: can('music.read'), once: true });
    // Once, as Settings opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const connected = !!s.status?.connected;
  return (
    <div className="stack" data-testid="music-settings">
      <h3>Music</h3>
      <div className="panel stack tight">
        <SpotifyRow />
      </div>
      {connected && desk && (
        <div className="panel stack tight music-choose">
          <h4 id={headingId}>Playlists</h4>
          <ul className="music-checks" aria-labelledby={headingId}>
            {(s.playlists ?? []).map((p) => (
              <li key={p.id}>
                <label className="music-check">
                  <input
                    type="checkbox"
                    checked={p.chosen}
                    onChange={(e) => void choose(p.id, e.target.checked)}
                    data-id={p.id}
                    data-testid="music-playlist-check"
                  />
                  <span className="body">{p.name}</span>
                </label>
              </li>
            ))}
          </ul>
          <p className="caption music-quiet" role="status" data-testid="music-reading">
            {s.readingLine ?? s.readNote ?? ''}
          </p>
          <div className="row">
            <button
              type="button"
              className="btn small"
              disabled={!!s.readingLine}
              onClick={() => void readAgain()}
              data-testid="music-read-again"
            >
              {READ_AGAIN}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
