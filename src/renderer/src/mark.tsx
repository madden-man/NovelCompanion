import './mark.css';

/** The file Vite serves for the mark (an asset url, or a `data:` url when small; the CSP allows both). */
export const MARK_URL = new URL('./mark.svg', import.meta.url).href;

/** A60 (EX-6, DS-8): the ribbon mark at 20px in the title bar, beside the app's name. */
export function AppMark() {
  return (
    <img className="app-mark" src={MARK_URL} width={20} height={20} alt="" data-testid="app-mark" />
  );
}
