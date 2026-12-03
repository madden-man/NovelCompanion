import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { sittingSummary, stepTime } from '../../../shared/domain/sitting';
import type { UndoCommand } from './undo';
import { useUndo } from './undo';
import { useEntries } from './data';
import { useWorkspaceOpen } from './Zh';
import { EmptyState } from './emptyState';
import './undoControls.css';

/**
 * ED-3, A43: Undo and Redo for the whole app, on every screen, with a This
 * sitting popover (DS-7) listing this session's steps newest first. Steps that were undone
 * sit on top, marked Undone, until Redo takes them again or a new change drops
 * them. Cmd+Z and Shift+Cmd+Z do the same as the buttons. EX-2: under the
 * title one line counts the sitting (the steps on the undo stack), each row
 * shows its time, and a step whose entry still lives opens it.
 */
export function UndoControls() {
  const undo = useUndo();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const popId = useId();
  const items = [
    ...undo.history.redo.map((cmd) => ({ cmd, redo: true })).reverse(),
    ...undo.history.undo.map((cmd) => ({ cmd, redo: false })),
  ];
  const summary = useMemo(
    () => sittingSummary(undo.counts, undo.startedAt),
    [undo.counts, undo.startedAt],
  );
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!pop.current?.contains(t) && !button.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  const nextUndo = undo.history.undo[0]?.label;
  const nextRedo = undo.history.redo[0]?.label;
  return (
    <div
      className="topbar-undo"
      role="group"
      aria-label="Undo and redo"
      // Escape on the Changes button or inside the popover closes it.
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return;
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
    >
      <button
        type="button"
        className="btn small"
        disabled={!undo.canUndo}
        onClick={() => void undo.undo()}
        title={nextUndo ? `Undo ${nextUndo}` : undefined}
        aria-keyshortcuts="Meta+Z"
        data-testid="top-undo"
      >
        Undo
      </button>
      <button
        type="button"
        className="btn small"
        disabled={!undo.canRedo}
        onClick={() => void undo.redo()}
        title={nextRedo ? `Redo ${nextRedo}` : undefined}
        aria-keyshortcuts="Shift+Meta+Z"
        data-testid="top-redo"
      >
        Redo
      </button>
      <button
        ref={button}
        type="button"
        className="btn small"
        aria-expanded={open}
        aria-controls={open ? popId : undefined}
        onClick={() => setOpen((o) => !o)}
        data-testid="top-changes"
      >
        This sitting
      </button>
      {open && (
        <div
          ref={pop}
          id={popId}
          className="changes-pop stack tight"
          role="dialog"
          aria-label="This sitting"
          data-testid="changes-popover"
        >
          <h2 className="title sitting-title">This sitting</h2>
          {items.length > 0 && (
            <p className="body sitting-summary" data-testid="sitting-summary">
              {summary}
            </p>
          )}
          <ul className="stack-list sitting-steps" data-testid="undo-history">
            {items.length === 0 ? (
              <li className="empty">
                <EmptyState sentence="Nothing changed yet." />
              </li>
            ) : (
              items.map((it, i) => (
                <StepRow key={i} cmd={it.cmd} redo={it.redo} onOpened={() => setOpen(false)} />
              ))
            )}
          </ul>
          <button type="button" className="btn small" onClick={close}>
            Close
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * EX-2: one step of This sitting. Its time is drawn by the stylesheet from
 * `data-time` in the row's `caption`, so the row's text stays the step's
 * label, which wears `body`. A step whose entry still lives is a button that
 * opens it.
 */
function StepRow(props: { cmd: UndoCommand; redo: boolean; onOpened: () => void }) {
  const { cmd, redo } = props;
  const text = redo ? `Undone: ${cmd.label}` : cmd.label;
  return (
    <li
      className={redo ? 'redo caption' : 'caption'}
      data-time={cmd.at === undefined ? undefined : stepTime(cmd.at)}
      data-testid="sitting-step"
    >
      <span className="body">
        {cmd.touched ? (
          <OpenStep touched={cmd.touched} text={text} onOpened={props.onOpened} />
        ) : (
          text
        )}
      </span>
    </li>
  );
}

function OpenStep(props: {
  touched: NonNullable<UndoCommand['touched']>;
  text: string;
  onOpened: () => void;
}) {
  const { collection, id } = props.touched;
  const open = useWorkspaceOpen();
  const lives = useEntries(collection).some((e) => e._id === id);
  if (!open || !lives) return <>{props.text}</>;
  return (
    <button
      type="button"
      className="sitting-open"
      onClick={() => {
        props.onOpened();
        open(collection, id);
      }}
    >
      {props.text}
    </button>
  );
}
