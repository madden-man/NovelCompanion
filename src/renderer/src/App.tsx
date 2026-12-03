import { useEffect, useRef, useState } from 'react';
import type { FormEvent, Ref } from 'react';
import type { Response } from '../../shared/ipc';
import { plainError } from './api';
import { BibleMenu } from './bibleMenu';
import { AppMark } from './mark';
import { ShelfCard } from './shelfCard';
import { uniqueSlug } from './bibleSlug';
import { Workspace } from './workspace/Workspace';
import { ConnectionBanner, ConnectionProvider, useConnection } from './connection';
import { useAppearance } from './appearance';
import { useCapabilities } from './capabilities';
import { usePhone } from './phone';
import { ImprintChoices, MongoSettings } from './workspace/settings';
import { DEFAULT_IMPRINT } from '../../shared/imprints';
import type { Imprint } from '../../shared/imprints';
import { saveBeforeSwitch } from './workspace/undo';
import { EmptyState } from './workspace/emptyState';

type BibleList = Response<'bible.list'>;
type Bible = Response<'bible.open'>['bible'];

export function App() {
  useAppearance();
  return (
    <ConnectionProvider>
      <Shell />
    </ConnectionProvider>
  );
}

function Shell() {
  const [list, setList] = useState<BibleList | null>(null);
  const [current, setCurrent] = useState<Bible | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumps when the whole bible was replaced (a restore or a file import), so every view loads again.
  const [reloads, setReloads] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  // ARCH-6: when the connection comes back (or goes), the list of bibles loads again.
  const connectionState = useConnection().status?.state;
  const can = useCapabilities();
  const phone = usePhone();

  useEffect(() => {
    let live = true;
    const load = () => {
      // A58 (PH-19): on the phone, a remembered bible the function will not open leaves the
      // chooser in view with the reason; the desk never answers with these codes.
      const current = window.api.invoke('bible.current', {}).catch((e: unknown) => {
        const code = (e as { code?: unknown } | null)?.code;
        if (code !== 'older' && code !== 'newer') throw e;
        if (live) setError(plainError(e));
        return { bible: null };
      });
      Promise.all([window.api.invoke('bible.list', {}), current])
        .then(([l, c]) => {
          if (!live) return;
          setList(l);
          setCurrent(c.bible);
        })
        .catch((e: unknown) => {
          if (live) setError(plainError(e));
        });
    };
    load();
    const off = window.api.on('bibles.changed', load);
    // EX-10: a card wears its bible's imprint, so a change under Appearance shows on the shelf.
    const offSettings = window.api.on('settings.changed', load);
    const offReload = window.api.on('bible.reloaded', (e) => {
      // A58 (PH-8, PH-10): a change made elsewhere redraws views in place, so typing stays.
      if (e.elsewhere) return;
      setReloads((n) => n + 1);
      setNotice(e.message);
    });
    return () => {
      live = false;
      off();
      offSettings();
      offReload();
    };
  }, [connectionState]);

  // While a bible opens (its migrations can take seconds), every Open button waits,
  // so a second click cannot start a second open of the same bible.
  const [opening, setOpening] = useState(false);
  // EX-10: the guard is a ref too, so two clicks in one tick (before the busy state draws) open once.
  const openingNow = useRef(false);
  const open = async (id: string) => {
    if (opening || openingNow.current) return;
    openingNow.current = true;
    setError(null);
    setOpening(true);
    try {
      // Pending edits land in the bible they were typed in, as on closing the window;
      // when one cannot be stored, this bible stays open and the error says what.
      await saveBeforeSwitch();
      const { bible } = await window.api.invoke('bible.open', { slug: id });
      setCurrent(bible);
    } catch (e) {
      setError(plainError(e));
    } finally {
      openingNow.current = false;
      setOpening(false);
    }
  };

  // A57: a new bible made from the header switcher opens at once; its ID comes from its name.
  const create = async (name: string, imprint?: Imprint): Promise<boolean> => {
    setError(null);
    try {
      await saveBeforeSwitch();
      const slug = uniqueSlug(
        name,
        (list?.bibles ?? []).map((b) => b.id),
      );
      const { bible } = await window.api.invoke('bible.create', {
        slug,
        name,
        ...(imprint ? { imprint } : {}),
      });
      await open(bible.id);
      return true;
    } catch (e) {
      setError(plainError(e));
      return false;
    }
  };

  // EX-8: the empty shelf's New bible button takes you to the form's name.
  const newName = useRef<HTMLInputElement>(null);
  const canCreate = list?.connection === 'connected' && can('bible.create');
  const bibles = (
    <>
      <section className="panel stack" aria-labelledby="bibles-heading">
        <h2 id="bibles-heading">Bibles</h2>
        <BibleSwitcher
          list={list}
          current={current}
          opening={opening}
          onOpen={open}
          onNew={canCreate ? () => newName.current?.focus() : undefined}
        />
      </section>
      {list && canCreate && (
        <NewBible taken={list.bibles.map((b) => b.id)} onError={setError} nameRef={newName} />
      )}
      {list?.connection === 'unavailable' && !current && can('mongo.status') && (
        <section className="panel stack" aria-labelledby="mongo-launch-heading">
          <h2 id="mongo-launch-heading">MongoDB connection</h2>
          <MongoSettings />
        </section>
      )}
    </>
  );

  return (
    <main className={current ? 'shell wide' : 'shell'}>
      {/* A58 U1: on the phone the bible's name is in the phone's own top bar. */}
      {!(phone && current) && (
        <header className={current ? 'app-head' : 'stack'}>
          <h1>
            <AppMark />
            Novel Companion
          </h1>
          {current && (
            <BibleMenu
              current={current}
              bibles={list?.bibles.length ? list.bibles : [current]}
              canCreate={list?.connection === 'connected' && can('bible.create')}
              busy={opening}
              onOpen={open}
              onCreate={create}
            />
          )}
        </header>
      )}
      <ConnectionBanner onOpened={(bible) => setCurrent(bible)} beforeOpen={saveBeforeSwitch} />
      {error && (
        <p className="callout crit" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="callout row" role="status" data-testid="reload-notice">
          <span>{notice}</span>
          <button type="button" className="btn small" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </p>
      )}
      {current ? (
        <Workspace
          key={reloads}
          bibleId={current.id}
          bibles={bibles}
          chooser={{
            current,
            bibles: list?.bibles.length ? list.bibles : [current],
            busy: opening,
            onOpen: open,
          }}
        />
      ) : (
        bibles
      )}
    </main>
  );
}

function BibleSwitcher(props: {
  list: BibleList | null;
  current: Bible | null;
  opening: boolean;
  onOpen: (id: string) => Promise<void>;
  onNew?: () => void;
}) {
  const { list, current, opening, onOpen, onNew } = props;
  // The connection banner already says why MongoDB is out of reach.
  const state = useConnection().status?.state;
  const banner = state === 'unavailable' || state === 'readOnly';
  if (!list) return <p aria-live="polite">Loading bibles.</p>;
  return (
    <>
      {list.connection === 'unavailable' && list.message && !banner && (
        <p className="callout warn" role="status">
          {list.message}
        </p>
      )}
      {list.bibles.length === 0 ? (
        <EmptyState
          sentence="No bibles yet."
          testId="no-bibles"
          action={onNew && { label: 'New bible', onClick: onNew }}
        />
      ) : (
        <ul className="bible-list" data-testid="bible-list">
          {list.bibles.map((b) => {
            const isOpen = current?.id === b.id;
            return (
              <li key={b.id}>
                <ShelfCard
                  name={b.name}
                  imprint={b.imprint}
                  aria-label={isOpen ? 'Open now' : `Open ${b.name}`}
                  aria-pressed={isOpen}
                  aria-busy={opening && !isOpen}
                  disabled={opening}
                  // The open bible's card is the current item: a click on it does nothing.
                  onClick={isOpen ? undefined : () => void onOpen(b.id)}
                />
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

/** The New bible form of the bible screen. A57: the ID is made from the name, so there is no ID to type. */
function NewBible(props: {
  taken: readonly string[];
  onError: (message: string | null) => void;
  nameRef?: Ref<HTMLInputElement>;
}) {
  const { taken, onError, nameRef } = props;
  const [name, setName] = useState('');
  const [imprint, setImprint] = useState<Imprint>(DEFAULT_IMPRINT);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    onError(null);
    setBusy(true);
    try {
      await window.api.invoke('bible.create', { slug: uniqueSlug(name, taken), name, imprint });
      setName('');
      setImprint(DEFAULT_IMPRINT);
    } catch (err) {
      onError(plainError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel stack" aria-labelledby="new-bible-heading">
      <h2 id="new-bible-heading">New bible</h2>
      <form className="stack" onSubmit={(e) => void submit(e)}>
        <label className="field">
          Name
          <input
            ref={nameRef}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="For example, East Winds"
            required
          />
        </label>
        <fieldset className="panel stack tight" data-testid="new-bible-imprint">
          <legend className="label">Imprint</legend>
          <ImprintChoices value={imprint} testId="new-bible-imprint" onPick={setImprint} />
        </fieldset>
        <div className="row">
          <button type="submit" className="btn primary" disabled={busy || !name.trim()}>
            Create bible
          </button>
        </div>
      </form>
    </section>
  );
}
