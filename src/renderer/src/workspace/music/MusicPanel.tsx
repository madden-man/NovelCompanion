import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PlaylistWire } from '../../../../shared/ipcMusic';
import { NO_PLAYLISTS_CHOSEN } from '../../../../shared/domain/music/lines';
import { Icon } from '../../icons';
import { EmptyState } from '../emptyState';
import { NOTHING_READ, STRIP } from './logic';
import { coverNear, open, useMusic } from './state';
import { deal, dealInto, takeDeal, unhush } from './motion';
import { SpotifyRow } from './MusicSettings';
import { Tile } from './Tile';
import './music.css';

/**
 * Where the focus goes when a screen inside Music gives way: a playlist's
 * row (by id) when its grid goes back, or the panel's first control ('*')
 * when Chapters with this album goes back. Never left on the page's body.
 */
let focusNext: string | null = null;

/** Chapters with this album gave way to the panel: its first control takes the focus. */
export function focusPanelNext(): void {
  focusNext = '*';
}

/**
 * A61 (MU-4, MU-8): the two screens inside Music, the desk's popover and the
 * phone's sheet: the list of chosen playlists (each its name and a strip of
 * six covers, no counts) and a playlist's grid of square tiles. Unconnected,
 * the Spotify row, so Music never leaves the app by itself. The column count
 * and the close come from whoever holds it; nothing here reads the window.
 */
export function MusicPanel(props: { columns: 3 | 4; onClose?: () => void }) {
  const s = useMusic();
  const chosen = (s.playlists ?? []).filter((p) => p.chosen);
  const shown = s.openPlaylist ? chosen.find((p) => p.id === s.openPlaylist) : undefined;
  const connected = !!s.status?.connected;
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (focusNext !== '*') return;
    focusNext = null;
    root.current?.querySelector<HTMLElement>('button')?.focus();
  }, []);
  return (
    <div className="music-panel stack tight" ref={root} data-testid="music-panel">
      {s.readingLine && (
        <p className="caption music-quiet" data-testid="music-panel-reading">
          {s.readingLine}
        </p>
      )}
      {/* Mounted and empty when there is nothing to say, so the status is announced. */}
      <p className="caption music-line" role="status" data-testid="music-play-note">
        {s.playNote ?? s.readNote ?? ''}
      </p>
      {!connected && s.status ? (
        <div className="music-connect" data-testid="music-unconnected">
          <SpotifyRow />
        </div>
      ) : shown ? (
        <Grid key={shown.id} playlist={shown} columns={props.columns} />
      ) : (
        connected && <List list={chosen} />
      )}
    </div>
  );
}

function List(props: { list: PlaylistWire[] }) {
  const s = useMusic();
  const playingUri = s.playing?.albumUri;
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    if (playingUri) void coverNear(playingUri);
  }, [playingUri]);
  // Back from a grid: its row takes the focus again.
  useLayoutEffect(() => {
    if (!focusNext || focusNext === '*') return;
    const id = focusNext;
    focusNext = null;
    nav.current
      ?.querySelector<HTMLElement>(`[data-testid="music-playlist"][data-id="${CSS.escape(id)}"]`)
      ?.focus();
  }, []);
  if (props.list.length === 0) {
    return s.readingLine ? null : <EmptyState sentence={NO_PLAYLISTS_CHOSEN} />;
  }
  return (
    <nav className="music-list" ref={nav} aria-label="Playlists" data-testid="music-list">
      {props.list.map((p) => {
        const strip = (s.shelves[p.id] ?? []).slice(0, STRIP);
        const here = s.playingFrom === p.id;
        const now = here && s.playing ? s.covers[s.playing.albumUri] : undefined;
        return (
          <button
            key={p.id}
            type="button"
            className="music-playlist"
            data-id={p.id}
            aria-current={here ? 'true' : undefined}
            data-testid="music-playlist"
            onClick={(e) => {
              deal(e.currentTarget, p.id);
              open(p.id);
            }}
          >
            <span className="music-playlist-name">
              <span className="title">{p.name}</span>
              {now && (
                <img
                  className="music-now"
                  src={now}
                  alt=""
                  draggable={false}
                  data-testid="music-playlist-now"
                />
              )}
            </span>
            <span className="music-strip" aria-hidden="true" data-testid="music-strip">
              {Array.from({ length: STRIP }, (_, i) => (
                <StripCell key={strip[i]?.albumUri ?? i} albumUri={strip[i]?.albumUri} />
              ))}
            </span>
          </button>
        );
      })}
    </nav>
  );
}

/** One of a strip's six cells: its cover once answered, `surface-2` until then. */
function StripCell(props: { albumUri: string | undefined }) {
  const s = useMusic();
  const uri = props.albumUri;
  const src = uri ? s.covers[uri] : undefined;
  useEffect(() => {
    if (uri && !src) void coverNear(uri);
  }, [uri, src]);
  return src ? (
    <img src={src} alt="" draggable={false} data-strip-cell={uri} />
  ) : (
    <span data-strip-cell={uri ?? ''} />
  );
}

/** Hushed while a click waits on Spotify; gone at once when the grid goes or the window hides. */
function useHush(): string | null {
  const s = useMusic();
  useEffect(() => {
    if (s.hushed && s.asked !== s.hushed) unhush();
  }, [s.asked, s.hushed]);
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === 'hidden') unhush(true);
    };
    document.addEventListener('visibilitychange', hidden);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      unhush(true);
    };
  }, []);
  return s.hushed;
}

function Grid(props: { playlist: PlaylistWire; columns: 3 | 4 }) {
  const { playlist } = props;
  const s = useMusic();
  const albums = s.shelves[playlist.id];
  const now = s.playing?.albumUri;
  const here = s.playingFrom === playlist.id || !s.playingFrom;
  // Opened from its row: the strip's covers travel to the first places, measured before the first paint.
  const [from] = useState(() => takeDeal(playlist.id));
  const tiles = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    head.current?.closest('[data-music-scroller]')?.scrollTo?.({ top: 0 });
    // Opened from its row: the way back takes the focus.
    back.current?.focus();
    if (from && tiles.current) {
      dealInto([...tiles.current.querySelectorAll<HTMLElement>('.music-cell')], from);
    }
  }, [from]);
  const hushed = useHush();
  return (
    <div className="music-grid-screen stack tight">
      <div className="music-grid-head" ref={head}>
        <button
          ref={back}
          type="button"
          className="btn small music-back"
          onClick={() => {
            focusNext = playlist.id;
            open(null);
          }}
          data-testid="music-back"
        >
          <Icon name="back" />
          Playlists
        </button>
        <h3 className="title music-grid-name">{playlist.name}</h3>
      </div>
      {albums && albums.length === 0 && !s.readingLine && <EmptyState sentence={NOTHING_READ} />}
      <div
        ref={tiles}
        className={`music-grid${hushed ? ' hush' : ''}`}
        role="group"
        aria-label="Albums"
        style={{ gridTemplateColumns: `repeat(${props.columns}, minmax(0, 1fr))` }}
        data-columns={props.columns}
        data-testid="music-grid"
      >
        {albums?.map((a) => (
          <Tile
            key={a.albumUri}
            playlist={playlist}
            album={a}
            pressed={here && now === a.albumUri}
          />
        ))}
      </div>
    </div>
  );
}
