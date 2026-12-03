import { ICON_PATHS } from './iconPaths';
import type { IconName } from './iconPaths';

export { ICON_PATHS } from './iconPaths';
export type { IconName } from './iconPaths';

/**
 * A60 (EX-6): the app's line icons, drawn from the one table in
 * `iconPaths.ts` (Lucide, ISC). Icons take `currentColor`: 18px with a 1.5
 * stroke on the desk, 24px with a 2 stroke on the phone.
 */

/** The stroke for each size: 1.5 at 18px on the desk, 2 at 24px on the phone. */
const STROKE = { 18: 1.5, 24: 2 } as const;

export function Icon(props: { name: IconName; size?: 18 | 24; className?: string }) {
  const size = props.size ?? 18;
  return (
    <svg
      className={`icon${props.className ? ` ${props.className}` : ''}`}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={STROKE[size]}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={ICON_PATHS[props.name]} />
    </svg>
  );
}
