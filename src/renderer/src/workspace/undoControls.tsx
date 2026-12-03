import { useEffect, useId, useRef, useState } from 'react';
import { useUndo } from './undo';

/**
 * ED-3, A43: Undo and Redo for the whole app, on every screen, with a This
 * sitting popover (DS-7) listing this session's steps newest first. Steps that were undone
 * sit on top, marked Undone, until Redo takes them again or a new change drops
 * them. Cmd+Z and Shift+Cmd+Z do the same as the buttons.
 */
export function UndoControls() {
  const undo = useUndo();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const popId = useId();
  const items = [
    ...undo.history.redo.map((c) => ({ label: c.label, redo: true })).reverse(),
    ...undo.history.undo.map((c) => ({ label: c.label, redo: false })),
  ];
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
          <span className="eyebrow">This sitting, newest first</span>
          <ul className="stack-list" data-testid="undo-history">
            {items.length === 0 ? (
              <li className="empty">No changes yet. The last 100 are kept.</li>
            ) : (
              items.map((it, i) => (
                <li key={i} className={it.redo ? 'redo' : undefined}>
                  {it.redo ? `Undone: ${it.label}` : it.label}
                </li>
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
