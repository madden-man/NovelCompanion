import { useEffect, useRef, useState } from 'react';
import type { PlaylistWire, ShelfAlbumWire } from '../../../../shared/ipcMusic';
import { clearAsked, coverNear, music, play, useMusic } from './state';
import { FAST_MS, fly, hush } from './motion';

/** How far below the scroller's fold a tile asks for its cover: about two rows. */
const NEAR = '0px 0px 240px 0px';

/**
 * The ring round the playing album (MU-5): there already when the grid opens
 * on it, drawn in one stroke over base when Spotify says yes, lifted over
 * fast when another album takes over. A square path from the top middle,
 * clockwise, as a pen goes (FlowState's `Ring`).
 */
function Ring(props: { on: boolean }) {
  const [mark, setMark] = useState<'there' | 'drawn' | 'lift' | null>(props.on ? 'there' : null);
  const [was, setWas] = useState(props.on);
  if (was !== props.on) {
    setWas(props.on);
    setMark(props.on ? 'drawn' : mark ? 'lift' : null);
  }
  useEffect(() => {
    if (mark !== 'lift') return;
    const t = setTimeout(() => setMark((m) => (m === 'lift' ? null : m)), FAST_MS);
    return () => clearTimeout(t);
  }, [mark]);
  if (!mark) return null;
  const d = 'M50 1H93A6 6 0 0 1 99 7V93A6 6 0 0 1 93 99H7A6 6 0 0 1 1 93V7A6 6 0 0 1 7 1Z';
  return (
    <svg
      className={`music-ring ${mark}`}
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-hidden="true"
      data-testid="music-ring"
      data-mark={mark}
    >
      <path d={d} pathLength={1} />
    </svg>
  );
}

/**
 * One cover (MU-4, MU-5): a click plays it and hushes the rest; Spotify's
 * yes draws its ring and flies it to the small cover. With no cover yet it
 * asks for one when it comes within 240px of the scroller's fold.
 */
export function Tile(props: { playlist: PlaylistWire; album: ShelfAlbumWire; pressed: boolean }) {
  const { playlist, album, pressed } = props;
  const s = useMusic();
  const ref = useRef<HTMLButtonElement>(null);
  const src = s.covers[album.albumUri];

  // Spotify said yes to this tile's click: the cover travels to the small cover (only then).
  useEffect(() => {
    if (!pressed || music().asked !== album.albumUri || !ref.current) return;
    void fly(ref.current, album.albumUri);
    clearAsked();
  }, [pressed, album.albumUri]);

  useEffect(() => {
    const el = ref.current;
    if (src || !el) return;
    if (typeof IntersectionObserver === 'undefined') {
      void coverNear(album.albumUri);
      return;
    }
    const io = new IntersectionObserver(
      (seen) => {
        if (!seen.some((e) => e.isIntersecting)) return;
        io.disconnect();
        void coverNear(album.albumUri);
      },
      { root: el.closest('[data-music-scroller]'), rootMargin: NEAR },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [src, album.albumUri, album.hasCover]);

  return (
    <div
      className="music-cell"
      data-chosen={s.hushed === album.albumUri ? '' : undefined}
      data-testid="music-cell"
    >
      <button
        ref={ref}
        type="button"
        className="music-tile"
        aria-label={`${album.album}, ${album.artist}`}
        aria-pressed={pressed}
        data-album={album.albumUri}
        data-testid="music-tile"
        onClick={() => {
          // The request leaves first; the motion runs beside it.
          void play(playlist, album);
          hush(album.albumUri);
        }}
      >
        {src ? <img src={src} alt="" draggable={false} /> : <span />}
      </button>
      <Ring on={pressed} />
    </div>
  );
}
