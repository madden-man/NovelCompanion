import { chipAge } from '../../../shared/domain/bookmark';
import { isPlainObject } from '../../../shared/domain/paths';
import { characterName, stateIn } from '../../../shared/domain/timeline';
import type { Entry } from './data';
import { useCountingNumber } from './useCountingNumber';
import { Zh } from './Zh';
import './personChip.css';

/**
 * EX-1: the age at a year as the person chip draws it, in `numeral` in
 * `time-ink`: the number while alive (counting to its new value when the year
 * moves), "born 2049", "died 2061", or a warning dot and "age unknown". Used
 * alone where a chip that is another control names the person (the capture
 * slip's Character chip).
 */
export function PersonAge(props: { character: Entry; year: number }) {
  const state = stateIn(props.character, props.year);
  const age = chipAge(state);
  const counted = useCountingNumber(state.state === 'alive' ? state.age : null);
  const text = state.state === 'alive' ? String(counted ?? state.age) : age.text;
  return (
    <span
      className={`person-chip-age numeral${age.warn ? ' warn' : ''}`}
      data-testid="person-chip-age"
    >
      {age.warn && <span className="person-chip-dot" aria-hidden="true" />}
      {text}
    </span>
  );
}

/**
 * EX-1: the one chip that names a character. The name in `body-strong`, the
 * Chinese name beside it in `cjk`, then the age at the story year
 * (`PersonAge`). The text is never set in a family colour. The parts are
 * apart by a space in the text, so the chip reads "Zhou Lan 周兰 57" aloud and
 * in its text, while the flex gap spaces them on screen.
 */
export function PersonChip(props: {
  character: Entry;
  year: number;
  /** With it, the name is a button that opens the person. */
  onOpen?: () => void;
  /** With it, a remove button with this label follows the age. */
  remove?: { label: string; onClick: () => void; disabled?: boolean };
}) {
  const { character, year, onOpen, remove } = props;
  const name = characterName(character);
  const names = isPlainObject(character.names) ? character.names : {};
  const chinese = typeof names.chinese === 'string' ? names.chinese.trim() : '';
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
      )}{' '}
      {chinese && (
        <>
          <span className="person-chip-zh cjk">
            <Zh text={chinese} actions={false} />
          </span>{' '}
        </>
      )}
      <PersonAge character={character} year={year} />
      {remove && (
        <button
          type="button"
          className="chip-remove"
          aria-label={remove.label}
          disabled={remove.disabled}
          onClick={remove.onClick}
        >
          ×
        </button>
      )}
    </span>
  );
}
