import { useEffect, useRef } from 'react';
import { NO_CHAPTER_HEARD } from '../../../../shared/domain/music/lines';
import type { AlbumRef } from '../../../../shared/ipcMusic';
import { entryTitle } from '../../../../shared/schema';
import { Icon } from '../../icons';
import { useChapterNumbers, useEntries } from '../data';
import { useWorkspaceOpen } from '../Zh';
import { EmptyState } from '../emptyState';
import { focusPanelNext } from './MusicPanel';
import { chaptersWithAlbum } from './logic';
import { backToPanel, coverNear, useMusic } from './state';
import './music.css';

/**
 * A61 (MU-7): Chapters with this album. The album and artist, then every
 * chapter that heard it, newest first, each opening the chapter and closing
 * Music; a quiet Music at the head goes back to the panel.
 */
export function AlbumChapters(props: { album: AlbumRef; onClose?: () => void }) {
  const { album } = props;
  const s = useMusic();
  const chapters = useEntries('chapters');
  const numbers = useChapterNumbers();
  const openEntry = useWorkspaceOpen();
  const live = new Map(chapters.map((c) => [c._id, c]));
  const rows = chaptersWithAlbum(s.heard, album.albumUri).flatMap((h) => {
    const c = live.get(h.chapterId);
    return c ? [{ h, c }] : [];
  });
  const src = s.covers[album.albumUri];
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    back.current?.focus();
  }, []);
  useEffect(() => {
    if (!src) void coverNear(album.albumUri);
  }, [src, album.albumUri]);
  return (
    <div className="music-album stack tight" data-testid="music-album-chapters">
      <div className="music-grid-head">
        <button
          ref={back}
          type="button"
          className="btn small music-back"
          onClick={() => {
            focusPanelNext();
            backToPanel();
          }}
          data-testid="music-album-back"
        >
          <Icon name="back" />
          Music
        </button>
      </div>
      <div className="music-album-head">
        {src ? <img className="music-now" src={src} alt="" draggable={false} /> : null}
        <p className="body music-album-name" data-testid="music-album-name">
          {album.album} · {album.artist}
        </p>
      </div>
      {rows.length === 0 ? (
        <EmptyState sentence={NO_CHAPTER_HEARD} />
      ) : (
        <nav className="music-chapters" aria-label="Chapters with this album">
          {rows.map(({ h, c }) => {
            const n = numbers.get(c._id);
            return (
              <button
                key={h.chapterId}
                type="button"
                className="body music-chapter"
                data-id={h.chapterId}
                data-testid="music-album-chapter"
                onClick={() => {
                  props.onClose?.();
                  openEntry?.('chapters', c._id);
                }}
              >
                {n === undefined ? entryTitle(c) : `Chapter ${n}, ${entryTitle(c)}`}
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}
