import { useEffect, useId, useRef, useState } from 'react';
import type { BackstoryPerson } from '../../../../shared/domain/backstoryGrid';
import { lifeYears } from '../../../../shared/domain/ages';
import { useWriteGuard } from '../../connection';
import { personLabel } from './MomentDialog';
import type { Entry } from '../data';
import { PersonChip } from '../personChip';

/**
 * SM-9, IP-13, A49: the head bar's creation controls, where the moments table
 * had them. With a person picked: their chip with the age (EX-1) and their
 * life, and Add a moment, at the story year, and Clear pick; while their
 * timeline is open (A50), Show everyone in place of Clear pick. With nobody picked: New moment, which asks
 * whose it is first. Either opens the new moment in the dialog. Off with the reason while
 * a snapshot is open read-only (ARCH-6).
 */
export function MomentCreate(props: {
  /** The picked person, or null. */
  person: BackstoryPerson | null;
  /** EX-1: the picked person's entry, drawn as a PersonChip with the age at `year`. */
  character?: Entry;
  /** The story year. */
  year: number;
  /** Everyone, in the grid's order: the "Whose moment" choices. */
  people: readonly BackstoryPerson[];
  /** A50: true while the picked person's timeline fills the section. */
  viewing?: boolean;
  /** EX-8: the empty timeline's own Add a moment stands in for this one. */
  noAdd?: boolean;
  /** A new moment for the person at the story year. */
  onAdd: (characterId: string) => Promise<void>;
  /** A50: back to everyone from the person's timeline, the pick kept. */
  onShowEveryone?: () => void;
  /** Back to nobody picked. */
  onClear: () => void;
}) {
  const { person } = props;
  const ro = useWriteGuard();
  const whoId = useId();
  const [asking, setAsking] = useState(false);
  const whoBox = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (asking) whoBox.current?.focus({ preventScroll: true });
  }, [asking]);

  if (person) {
    return (
      <span className="row tight bs-create">
        <span className="bs-picked" data-testid="picked-person">
          {props.character ? (
            <PersonChip character={props.character} year={props.year} />
          ) : (
            person.name
          )}
          <span className="bs-years">, {lifeYears(person)}</span>
        </span>
        {!props.noAdd && (
          <button
            type="button"
            className="btn small primary"
            disabled={ro.off}
            {...ro.tip}
            onClick={() => void props.onAdd(person.id)}
          >
            Add a moment
          </button>
        )}
        {props.viewing && props.onShowEveryone ? (
          <button type="button" className="btn small" onClick={props.onShowEveryone}>
            Show everyone
          </button>
        ) : (
          <button type="button" className="btn small" onClick={props.onClear}>
            Clear pick
          </button>
        )}
      </span>
    );
  }
  if (!asking) {
    return (
      <span className="row tight bs-create">
        <button
          type="button"
          className="btn small primary"
          disabled={ro.off}
          {...ro.tip}
          onClick={() => setAsking(true)}
        >
          New moment
        </button>
      </span>
    );
  }
  return (
    <span className="row tight bs-create bs-ask">
      <label htmlFor={whoId}>Whose moment</label>
      <select
        id={whoId}
        ref={whoBox}
        defaultValue=""
        disabled={ro.off}
        onChange={(e) => {
          const id = e.target.value;
          if (!id) return;
          setAsking(false);
          void props.onAdd(id);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            setAsking(false);
          }
        }}
      >
        <option value="" disabled>
          None
        </option>
        {props.people.map((p) => (
          <option key={p.id} value={p.id}>
            {personLabel(p)}
          </option>
        ))}
      </select>
      <button type="button" className="btn small" onClick={() => setAsking(false)}>
        Cancel
      </button>
    </span>
  );
}
