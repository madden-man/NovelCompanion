import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { call } from '../../api';
import { useCapabilities } from '../../capabilities';
import { useReadOnly } from '../../connection';
import { Icon } from '../../icons';
import { useStoryTime } from '../storyTime';
import { AlbumChapters } from './AlbumChapters';
import { MusicPanel } from './MusicPanel';
import { smallCoverAlbum } from './logic';
import { inFlight } from './motion';
import {
  clearAsked,
  closeMusic,
  coverNear,
  load,
  music,
  openMusic,
  showAlbum,
  startPoll,
  useMusic,
} from './state';
import type { HeardWrite } from './state';
import './music.css';

/**
 * The small cover (MU-4, MU-6, MU-7): the chapter being written's album,
 * else what is playing. A cover a click is sending here waits unseen until
 * the copy lands. Clicking it opens Chapters with this album.
 */
export function useSmallCover() {
  const s = useMusic();
  const story = useStoryTime();
  const album = smallCoverAlbum(s.heard, story.time?.chapterId, s.playing);
  const uri = album?.albumUri;
  const src = uri ? s.covers[uri] : undefined;
  useEffect(() => {
    if (uri && !src) void coverNear(uri);
  }, [uri, src]);
  const landing = !!uri && (s.flying === uri || (s.asked === uri && s.playing?.albumUri === uri));
  return { album, src, landing };
}

/** MU-7: the chapter's first album, written onto the bible (a write channel). */
const writeHeard: HeardWrite = async (chapterId, album) =>
  (await call('music.heard', { chapterId, album })).heard;

/**
 * MU-6: what is playing, at once and every 20 s while the account is
 * connected and the window in front; the first album heard while a chapter
 * is picked is written onto it, never while the bible is read-only (ARCH-6).
 * The desk runs it from Music; the phone runs it where its Music lives.
 */
export function useMusicPoll(): void {
  const s = useMusic();
  const story = useStoryTime();
  const readOnly = useReadOnly();
  const connected = !!s.status?.connected;
  const chapterId = readOnly ? null : (story.time?.chapterId ?? null);
  useEffect(() => {
    if (!connected) return;
    return startPoll(() => chapterId, writeHeard);
  }, [connected, chapterId]);

  // Spotify said yes to a click whose tile is gone (Music closed, or back to the list): nothing
  // will fly, so the click is let go now, and reopening the grid flies no cover nobody clicked.
  const playingUri = s.playing?.albumUri;
  const asked = s.asked;
  useEffect(() => {
    if (!playingUri || asked !== playingUri) return;
    const f = requestAnimationFrame(() => {
      const tile = document.querySelector(
        `[data-testid="music-tile"][data-album="${CSS.escape(playingUri)}"]`,
      );
      if (!tile && !inFlight(playingUri) && music().asked === playingUri) clearAsked();
    });
    return () => cancelAnimationFrame(f);
  }, [playingUri, asked]);
}

/**
 * A61 (MU-4, MU-6): Music in the top bar, after Desk, the small cover beside
 * it, and the popover under the bar holding the panel or Chapters with this
 * album. Escape, a click away, or Music again closes it. While the account
 * is connected and the window in front, what is playing is read at once and
 * every 20 s.
 */
export function MusicButton() {
  const s = useMusic();
  const can = useCapabilities();
  const button = useRef<HTMLButtonElement>(null);
  const control = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const popId = useId();
  const mini = useSmallCover();

  useEffect(() => {
    void load({ read: can('music.read') });
    return () => closeMusic();
    // Once per workspace: a bible switch mounts it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useMusicPoll();

  // Under the bar, whatever the bar's height: measured before the popover paints.
  useLayoutEffect(() => {
    const bar = control.current?.closest('.ws-topbar');
    if (!s.open || !bar || !control.current || !pop.current) return;
    const below = bar.getBoundingClientRect().bottom - control.current.getBoundingClientRect().top;
    pop.current.style.top = `calc(${below}px + var(--space-2))`;
  }, [s.open]);

  useEffect(() => {
    if (!s.open) return;
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!pop.current?.contains(t) && !control.current?.contains(t)) closeMusic();
    };
    // Escape closes it from inside it, or from the page's body when a screen inside it went away;
    // never from a field elsewhere on the page.
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const active = document.activeElement;
      const here = !active || active === document.body || !!control.current?.contains(active);
      if (!here) return;
      e.preventDefault();
      closeMusic();
      button.current?.focus();
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', escape);
    };
  }, [s.open]);

  const close = () => {
    closeMusic();
    button.current?.focus();
  };

  return (
    <div ref={control} className="music-control">
      <button
        ref={button}
        type="button"
        className="btn small music-word"
        aria-expanded={s.open}
        aria-controls={s.open ? popId : undefined}
        onClick={() => (s.open ? close() : openMusic({ read: can('music.read') }))}
        data-music-word=""
        data-testid="top-music"
      >
        <Icon name="music" />
        Music
      </button>
      {mini.album && (
        <button
          type="button"
          className="music-mini"
          aria-label={`${mini.album.album}, chapters with this album`}
          onClick={() => mini.album && showAlbum(mini.album)}
          data-music-mini={mini.album.albumUri}
          data-landing={mini.landing ? '' : undefined}
          data-testid="top-music-cover"
        >
          {mini.src ? <img src={mini.src} alt="" draggable={false} /> : <span />}
        </button>
      )}
      {s.open && (
        <div
          ref={pop}
          id={popId}
          className="music-pop"
          role="dialog"
          aria-label="Music"
          data-music-scroller=""
          data-testid="music-popover"
        >
          {s.albumFor ? (
            <AlbumChapters album={s.albumFor} onClose={closeMusic} />
          ) : (
            <MusicPanel columns={4} onClose={close} />
          )}
        </div>
      )}
    </div>
  );
}

/**
 * A61 (MU-7): the chapter being written's album beside the bookmark on the
 * desk, opening Chapters with this album. Nothing when the chapter has none.
 */
export function DeskAlbum() {
  const s = useMusic();
  const story = useStoryTime();
  const chapterId = story.time?.chapterId;
  const own = chapterId ? s.heard.find((h) => h.chapterId === chapterId) : undefined;
  const src = own ? s.covers[own.albumUri] : undefined;
  useEffect(() => {
    if (own && !src) void coverNear(own.albumUri);
  }, [own, src]);
  if (!own) return null;
  const album = { albumUri: own.albumUri, album: own.album, artist: own.artist };
  return (
    <button
      type="button"
      className="music-desk-album"
      aria-label={`${own.album}, ${own.artist}`}
      onClick={() => showAlbum(album)}
      data-testid="desk-album"
    >
      {src ? <img src={src} alt="" draggable={false} /> : <span />}
    </button>
  );
}
