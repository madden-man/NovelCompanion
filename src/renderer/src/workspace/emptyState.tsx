import './emptyState.css';

/** The one control an empty screen offers: the screen's own add, under its own name. */
export interface EmptyAction {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  /** The read-only reason (ARCH-6), as the screen's own add shows it. */
  title?: string;
  testId?: string;
}

/**
 * EX-8: where a list or a screen has nothing to show, one sentence in `body`
 * `ink-2` says what is missing and, when the screen can add it, one primary
 * button beside it does exactly what the screen's add does. The sentence
 * states a fact and never says how (IP-19). On the phone the button is 44px
 * tall (PH-35). `testId` marks the sentence, so a test reads its words alone.
 */
export function EmptyState(props: {
  sentence: string;
  action?: EmptyAction;
  testId?: string;
  className?: string;
}) {
  const { action } = props;
  return (
    <div className={props.className ? `empty-state ${props.className}` : 'empty-state'}>
      <p className="body empty-state-sentence" data-testid={props.testId}>
        {props.sentence}
      </p>
      {action && (
        <button
          type="button"
          className="btn primary empty-state-action"
          disabled={action.disabled}
          title={action.title}
          data-testid={action.testId}
          onClick={action.onClick}
        >
          {action.label}
        </button>
      )}
    </div>
  );
}
