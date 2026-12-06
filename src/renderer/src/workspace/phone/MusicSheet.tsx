import { useEffect, useLayoutEffect, useRef } from 'react';
import { AlbumChapters } from '../music/AlbumChapters';
import { useMusicPoll } from '../music/MusicButton';
import { MusicPanel } from '../music/MusicPanel';
import { closeMusic, load, music, openMusic, useMusic } from '../music/state';
import { usePhoneNav } from './nav';
import { PhoneSheet } from './Sheet';
import { takeReveal, watchReveal } from './musicReveal';
import './phoneMusic.css';

/**
 * A61 (MU-6, MU-8): Music on the phone. Mounted once in the frame: the
 * account and the chosen shelves load, what is playing is read every 20 s
 * while the page is in front and connected, and a Spotify return opens the
 * sheet on its line unless Settings is the page showing. The sheet (More,
 * Music) holds the panel at three columns; the phone reads no playlist, so
 * it offers no checkbox and no Read again.
 */
export function MusicSheet() {
  const nav = usePhoneNav();
  const showing = nav.sheet === 'music';

  useEffect(() => {
    void load({ read: false });
    return () => closeMusic();
  }, []);

  useMusicPoll();

  // The sheet is the state's `open`: opened on the list, closed by back, a swipe or the scrim.
  useEffect(() => {
    if (showing) openMusic({ read: false });
    else if (music().open) closeMusic();
  }, [showing]);

  // A return asks to be shown: the sheet opens on its line, unless Settings is showing it.
  // Two frames on, as FlowState's `afterMount`: the nav's first history entry is written first.
  useEffect(
    () =>
      watchReveal(() => {
        if (!takeReveal()) return;
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const top = nav.top;
            if (top?.kind === 'screen' && top.screen === 'settings') return;
            nav.openSheet('music');
          }),
        );
      }),
    [nav],
  );

  return (
    <PhoneSheet name="music" label="Music" title testId="music-sheet">
      <MusicSheetBody onClose={nav.closeSheet} />
    </PhoneSheet>
  );
}

function MusicSheetBody(props: { onClose: () => void }) {
  const s = useMusic();
  const here = useRef<HTMLDivElement>(null);
  // The sheet's body is what scrolls: tiles ask for covers near its fold.
  useLayoutEffect(() => {
    const body = here.current?.closest('.ph-sheet-body');
    body?.setAttribute('data-music-scroller', '');
    return () => body?.removeAttribute('data-music-scroller');
  }, []);
  return (
    <div ref={here} className="ph-music">
      {s.albumFor ? (
        <AlbumChapters album={s.albumFor} onClose={props.onClose} />
      ) : (
        <MusicPanel columns={3} onClose={props.onClose} />
      )}
    </div>
  );
}
