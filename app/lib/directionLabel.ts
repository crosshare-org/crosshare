import { t } from '@lingui/core/macro';
import { Direction, directionString } from './types.js';

/**
 * Localized display name for clue list headers.
 *
 * Kept out of types.ts because that module is also loaded by scripts and cloud
 * functions, which don't run the lingui macro transform.
 */
export function directionLabel(dir: Direction): string {
  switch (dir) {
    case Direction.Across:
      return t`Across`;
    case Direction.Down:
      return t`Down`;
    case Direction.Diagonal:
    case Direction.DiagonalDownLeft:
      return directionString(dir);
  }
}
