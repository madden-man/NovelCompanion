/**
 * A61 (MU-1, MU-8): a Spotify return asks the phone's Music sheet to open on
 * its line (FlowState shows its Settings). The page's sign-in
 * (`src/web/music.ts`) asks; the sheet in the frame answers once it mounts.
 */
let revealing = false;
const revealers = new Set<() => void>();

/** A return was finished, or came back empty: show its line. */
export function reveal(): void {
  revealing = true;
  for (const fn of [...revealers]) fn();
}

/** Called when a return asks to be shown, now if one already did. Returns the stop. */
export function watchReveal(fn: () => void): () => void {
  revealers.add(fn);
  if (revealing) fn();
  return () => revealers.delete(fn);
}

/** Whether a return asks to be shown; asking answers it. */
export function takeReveal(): boolean {
  const r = revealing;
  revealing = false;
  return r;
}
