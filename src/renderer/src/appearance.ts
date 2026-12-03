import { useEffect } from 'react';
import type { Appearance } from '../../shared/ipcApp';
import type { Imprint } from '../../shared/imprints';
import { call } from './api';
import { useBibleSettings } from './workspace/bibleSettings';

/**
 * ST-1: light, dark, or system, applied live through `data-theme` on the
 * root element. `system` leaves the colours to the system setting through
 * the `prefers-color-scheme` rules in theme.css.
 */
export function applyAppearance(appearance: Appearance): void {
  document.documentElement.setAttribute('data-theme', appearance);
}

/** Load the stored appearance once, when the app starts. */
export function useAppearance(): void {
  useEffect(() => {
    void call('appearance.get', {})
      .then((r) => applyAppearance(r.appearance))
      .catch(() => undefined);
  }, []);
}

/**
 * A59 (DS-3): dress the app in an imprint through `data-imprint` on the root
 * element. Always set, `saga` included, so CSS and tests can read it.
 */
export function applyImprint(imprint: Imprint): void {
  document.documentElement.setAttribute('data-imprint', imprint);
}

/**
 * A59 (DS-3, DS-5): the open bible's imprint and Plain names, applied to the
 * root element whenever they change: when the settings arrive on open, on a
 * settings change, on `bible.reloaded` and on a bible switch. Mounted once,
 * in `Workspace`; read it anywhere else for the rail's names.
 */
export function useImprint(): { imprint: Imprint; plainNames: boolean } {
  const { imprint, plainNames } = useBibleSettings();
  useEffect(() => applyImprint(imprint), [imprint]);
  return { imprint, plainNames };
}
