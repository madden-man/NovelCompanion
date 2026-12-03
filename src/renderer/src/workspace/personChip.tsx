import { chipAge } from '../../../shared/domain/bookmark';
import { isPlainObject } from '../../../shared/domain/paths';
import { characterName, stateIn } from '../../../shared/domain/timeline';
import type { Entry } from './data';
import { useCountingNumber } from './useCountingNumber';
import { Zh } from './Zh';
import './personChip.css';

/**
 * EX-1: the one chip that names a character. The name in `body-strong`, the
 * Chinese name beside it in `cjk`, then the age at the story year in
 * `numeral` in `time-ink`: the number while alive (counting to its new value
 * when the year moves), "born 2049", "died 2061", or a warning dot and "age
 * unknown". The text is never set in a family colour.
 */
export function PersonChip(props: {
  character: Entry;
  year: number;
  /** With it, the name is a button that opens the person. */
  onOpen?: () => void;
  /** With it, a remove button with this label follows the age. */
  remove?: { label: string; onClick: () => void };
}) {
  const { character, year, onOpen, remove } = props;
  const name = characterName(character);
  const names = isPlainObject(character.names) ? character.names : {};
  const chinese = typeof names.chinese === 'string' ? names.chinese.trim() : '';
  const state = stateIn(character, year);
  const age = chipAge(state);
  const counted = useCountingNumber(state.state === 'alive' ? state.age : null);
  const text = state.state === 'alive' ? String(counted ?? state.age) : age.text;
  return (
    <span className="chip person-chip" data-testid="person-chip" data-id={character._id}>
      {onOpen ? (
        <button type="button" className="person-chip-name body-strong" onClick={onOpen}>
          <Zh text={name} actions={false} />
        </button>
      ) : (
        <span className="person-chip-name body-strong">
          <Zh text={name} actions={false} />
        </span>
      )}
      {chinese && (
        <span className="person-chip-zh cjk">
          <Zh text={chinese} actions={false} />
        </span>
      )}
      <span
        className={`person-chip-age numeral${age.warn ? ' warn' : ''}`}
        data-testid="person-chip-age"
      >
        {age.warn && <span className="person-chip-dot" aria-hidden="true" />}
        {text}
      </span>
      {remove && (
        <button
          type="button"
          className="chip-remove"
          aria-label={remove.label}
          onClick={remove.onClick}
        >
          ×
        </button>
      )}
    </span>
  );
}
