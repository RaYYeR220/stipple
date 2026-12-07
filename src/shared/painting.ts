import { wrapX } from './field';
import type { Pt } from './field';

/**
 * The community painting's coverage grid: the field cut into PAINT_COLS × PAINT_ROWS cells, and a
 * cell counts as painted once any revealed dot has landed in it. Shared so the client can say
 * exactly what a player's own dots would add.
 */
export const PAINT_COLS = 96;
export const PAINT_ROWS = 48;

/** Row-major cell index of a field point. */
export function paintCell(p: Pt): number {
  const col = Math.min(PAINT_COLS - 1, Math.max(0, Math.floor(wrapX(p.x) * PAINT_COLS)));
  const row = Math.min(PAINT_ROWS - 1, Math.max(0, Math.floor(p.y * PAINT_ROWS)));
  return row * PAINT_COLS + col;
}
