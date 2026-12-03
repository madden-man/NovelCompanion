import type { ButtonHTMLAttributes } from 'react';
import { IMPRINT_INFO } from '../../shared/imprints';
import type { Imprint } from '../../shared/imprints';
import './shelf.css';

/**
 * A60 (EX-10): a bible on the shelf. The card carries its bible's imprint
 * (`data-imprint`), so `theme.css`'s element-scoped tokens dress it in that
 * bible's colours and display face wherever it stands. The whole card is one
 * button; the caller gives it its label and its open behaviour. On the
 * chooser it shows the name in `display-xl` and the room in `caption`; in the
 * switcher (`compact`) only the name, in `title`. It never prints the ID.
 */
export function ShelfCard(
  props: {
    name: string;
    /** Absent for a bible the list has not answered for yet; the card then wears the window's imprint. */
    imprint?: Imprint;
    compact?: boolean;
  } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'className' | 'children'> & {
      'data-row'?: boolean;
    },
) {
  const { name, imprint, compact, ...button } = props;
  return (
    <article
      className={compact ? 'shelf-card compact' : 'shelf-card'}
      data-imprint={imprint}
      data-testid="shelf-card"
    >
      <button type="button" className="shelf-card-open" {...button}>
        <span className={compact ? 'title shelf-card-name' : 'display-xl shelf-card-name'}>
          {name}
        </span>
        {!compact && imprint && (
          <span className="caption shelf-card-room">{IMPRINT_INFO[imprint].room}</span>
        )}
      </button>
    </article>
  );
}
