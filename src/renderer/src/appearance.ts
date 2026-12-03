import {
  useRef,
  createContext,
  createElement,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import type { Appearance } from '../../shared/ipcApp';
import { DEFAULT_IMPRINT } from '../../shared/imprints';
import type { Imprint } from '../../shared/imprints';
import { call } from './api';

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

/** The imprint and Plain names of the open bible, as `ImprintProvider` holds them. */
export interface ImprintState {
  imprint: Imprint;
  plainNames: boolean;
  /** Counts the settings reads, so a screen can tell a fresh read from the same values. */
  read: number;
}

const ImprintContext = createContext<ImprintState>({
  imprint: DEFAULT_IMPRINT,
  plainNames: false,
  read: 0,
});

/**
 * A59 (DS-3): the one source of the open bible's imprint. It holds nothing
 * until `settings.get` answers for this bible, then sets `data-imprint` on the
 * root element before that paint, so a fantasy bible never shows saga first.
 * It follows `settings.changed`, `bible.reloaded` and a bible switch, and
 * takes the attribute off when no bible is open. The screens under it wait
 * for the first answer (one round trip), so the rail's names are never wrong.
 */
export function ImprintProvider(props: { bible: string; children: ReactNode }) {
  const { bible } = props;
  const [known, setKnown] = useState<(ImprintState & { bible: string }) | null>(null);
  const reads = useRef(0);
  useEffect(() => {
    let live = true;
    let asked = 0;
    const load = () => {
      const n = ++asked;
      call('settings.get', {})
        .then((s) => {
          if (live && n === asked) {
            setKnown({
              bible,
              imprint: s.imprint,
              plainNames: s.plainNames,
              read: ++reads.current,
            });
          }
        })
        .catch(() => {
          // Settings that cannot be read keep what was known, or the default.
          if (live && n === asked) {
            setKnown((k) =>
              k?.bible === bible
                ? k
                : { bible, imprint: DEFAULT_IMPRINT, plainNames: false, read: ++reads.current },
            );
          }
        });
    };
    load();
    const offs = [
      window.api.on('settings.changed', load),
      window.api.on('bible.reloaded', load),
      window.api.on('bibles.changed', load),
    ];
    return () => {
      live = false;
      for (const off of offs) off();
    };
  }, [bible]);
  const current = known?.bible === bible ? known : null;
  const imprint = current?.imprint ?? null;
  const plainNames = current?.plainNames ?? false;
  const read = current?.read ?? 0;
  useLayoutEffect(() => {
    if (imprint) document.documentElement.setAttribute('data-imprint', imprint);
  }, [imprint]);
  useLayoutEffect(() => () => document.documentElement.removeAttribute('data-imprint'), []);
  const value = useMemo(
    () => (imprint ? { imprint, plainNames, read } : null),
    [imprint, plainNames, read],
  );
  if (!value) return null;
  return createElement(ImprintContext.Provider, { value }, props.children);
}

/** A59 (DS-3, DS-5): the open bible's imprint and Plain names, from `ImprintProvider`. */
export function useImprint(): ImprintState {
  return useContext(ImprintContext);
}
