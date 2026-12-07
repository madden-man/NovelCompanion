import { music, setMusic } from './state';
import { STRIP } from './logic';

/**
 * A61 (MU-5, D8): how a cover moves, FlowState's `src/ui/music/motion.ts`
 * in this app's measures (DESIGN.md, Motion). A click hushes the other
 * tiles while it waits on Spotify; only when Spotify says yes does a copy of
 * the cover fly to the small cover in the bar and land there, on the
 * imprint's `--settle`; a playlist opened deals its strip's covers into the
 * grid's first places. Under `prefers-reduced-motion` none of this runs and
 * every state still lands. No drop ring: the press is EX-9's.
 */

export const FAST_MS = 120;
export const BASE_MS = 200;
export const SLOW_MS = 320;
export const EASE = 'cubic-bezier(.2,.7,.2,1)';

/** Reduced motion: nothing here moves. */
export const still = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

const frames = () =>
  new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

/** The imprint's settle, read from the element as the year dial's stylesheet reads it. */
function settle(el: Element): string {
  return getComputedStyle(el).getPropertyValue('--settle').trim() || EASE;
}

// the hush

let hushedAt = 0;
let lifting: ReturnType<typeof setTimeout> | undefined;

/** A cover clicked: the others hush now. */
export function hush(albumUri: string): void {
  clearTimeout(lifting);
  if (still()) {
    if (music().hushed) setMusic({ hushed: null });
    return;
  }
  hushedAt = performance.now();
  setMusic({ hushed: albumUri });
}

/**
 * The answer came (either way): the others come back once the hush has
 * lasted base, so a quick answer still reads as a hush. `now` lets go at
 * once: the grid going away, or the window hidden.
 */
export function unhush(now = false): void {
  clearTimeout(lifting);
  if (!music().hushed) return;
  const left = now ? 0 : hushedAt + BASE_MS - performance.now();
  if (left <= 0) {
    setMusic({ hushed: null });
    return;
  }
  lifting = setTimeout(() => setMusic({ hushed: null }), left);
}

// the flight

/** Where a small cover sits for an album, and the Music word (the phone may place its own). */
const MINI = '[data-music-mini]';
const WORD = '[data-music-word]';

const shown = (el: Element | null): el is HTMLElement =>
  !!el && (el as HTMLElement).getBoundingClientRect().width > 0;

export const inFlight = (albumUri: string): boolean => music().flying === albumUri;

/**
 * Spotify said yes: a copy of the clicked cover travels from its tile to
 * the small cover and lands at its size over slow on `--settle`; the small
 * cover waits unseen until it arrives. With no small cover for this album
 * the copy goes to the Music word and fades; with neither on screen nothing
 * flies.
 */
export async function fly(tile: HTMLElement, albumUri: string): Promise<void> {
  if (still() || inFlight(albumUri)) return;
  setMusic({ flying: albumUri });
  let copy: HTMLImageElement | null = null;
  try {
    await frames();
    if (typeof tile.animate !== 'function') return;
    const img = tile.querySelector('img');
    if (!img?.src || !tile.isConnected) return;
    const mini = [...document.querySelectorAll<HTMLElement>(MINI)].find(
      (m) => m.dataset.musicMini === albumUri && shown(m),
    );
    const word = [...document.querySelectorAll<HTMLElement>(WORD)].find(shown);
    const aim = mini ?? word;
    if (!aim) return;
    const from = tile.getBoundingClientRect();
    const to = aim.getBoundingClientRect();
    const size = mini ? to.width : Math.min(to.width, to.height);
    const x = to.left + (to.width - size) / 2;
    const y = to.top + (to.height - size) / 2;
    copy = document.createElement('img');
    copy.className = 'music-fly';
    copy.src = img.src;
    copy.alt = '';
    copy.setAttribute('aria-hidden', 'true');
    Object.assign(copy.style, {
      left: `${from.left}px`,
      top: `${from.top}px`,
      width: `${from.width}px`,
      height: `${from.height}px`,
    });
    document.body.appendChild(copy);
    const s = size / from.width;
    const end = `translate(${x - from.left}px, ${y - from.top}px) scale(${s})`;
    const keys: Keyframe[] = mini
      ? [{ transform: 'none' }, { transform: end }]
      : [
          { transform: 'none', opacity: 1 },
          { opacity: 1, offset: 0.6 },
          { transform: end, opacity: 0 },
        ];
    const run = copy.animate(keys, { duration: SLOW_MS, easing: settle(aim), fill: 'forwards' });
    await run.finished.catch(() => undefined);
  } catch {
    // A flight that cannot run is skipped; the state has landed already.
  } finally {
    copy?.remove();
    // A later click's flight owns it now; leave it be.
    if (music().flying === albumUri) setMusic({ flying: null });
  }
}

// the deal

/** The strip's covers as they stood when the row was clicked, by album, for the grid to take over. */
let dealt: { id: string; covers: { uri: string; rect: DOMRect }[] } | null = null;

/** A playlist row clicked: remember where its strip's six covers were, and which album each is. */
export function deal(row: HTMLElement, id: string): void {
  dealt = still()
    ? null
    : {
        id,
        covers: [...row.querySelectorAll<HTMLElement>('[data-strip-cell]')]
          .slice(0, STRIP)
          .flatMap((c) => {
            const uri = c.dataset.stripCell ?? '';
            return uri ? [{ uri, rect: c.getBoundingClientRect() }] : [];
          }),
      };
}

export type Dealt = { uri: string; rect: DOMRect }[];

/** The grid's first render takes the strip it was opened from (once; Playlists and back opens it plain). */
export function takeDeal(id: string): Dealt | null {
  const d = dealt;
  dealt = null;
  return d && d.id === id ? d.covers : null;
}

/**
 * Before the grid is painted: each tile whose album was in the strip starts
 * where its strip cover was and travels to its place, paired by album.
 */
export function dealInto(cells: HTMLElement[], covers: Dealt): void {
  if (still()) return;
  for (const { uri, rect: a } of covers) {
    const t = cells.find((c) => c.querySelector(`[data-album="${CSS.escape(uri)}"]`));
    if (!t || typeof t.animate !== 'function') continue;
    const b = t.getBoundingClientRect();
    if (!b.width || !b.height) continue;
    t.animate(
      [
        {
          transformOrigin: '0 0',
          transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width}, ${a.height / b.height})`,
        },
        { transformOrigin: '0 0', transform: 'none' },
      ],
      { duration: SLOW_MS, easing: EASE },
    );
  }
}
