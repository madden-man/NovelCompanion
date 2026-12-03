import { Icon as LineIcon } from '../../icons';
import type { IconName } from '../../icons';

export type { IconName } from '../../icons';

/** A58 U1, A60 (EX-6): the phone's line icons, from the app's one table, 24 px in `currentColor`. */
export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <LineIcon name={name} size={24} className={`ph-icon${className ? ` ${className}` : ''}`} />
  );
}
