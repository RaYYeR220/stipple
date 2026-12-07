import type { Pt } from '../../shared/field';
import { PAINT_COLS, PAINT_ROWS, paintCell } from '../../shared/painting';

/** Coverage maths and copy for the community painting. Pure, no DOM. */

const CELLS = PAINT_COLS * PAINT_ROWS;

export function cellsOf(points: readonly Pt[]): Set<number> {
  const s = new Set<number>();
  for (const p of points) s.add(paintCell(p));
  return s;
}

/**
 * What the player's own dots would add to the painting. Only answerable when `points` is every
 * dot (`points.length === totalDots`, no sampling): otherwise a cell that looks empty here may be
 * painted by a dot the sample left out, and the gain would be a guess. Null then, or when the
 * dots add nothing.
 */
export function coverageGain(points: readonly Pt[], totalDots: number, add: readonly Pt[]): { before: number; after: number } | null {
  if (points.length !== totalDots || add.length === 0) return null;
  const cells = cellsOf(points);
  const before = cells.size / CELLS;
  for (const p of add) cells.add(paintCell(p));
  const after = cells.size / CELLS;
  return after > before ? { before, after } : null;
}

/** "39%", "4.2%", "<0.1%": whole percent from 10% up, one decimal below. */
export function pctShort(fraction: number): string {
  const v = Math.max(0, fraction) * 100;
  if (v === 0) return '0%';
  if (v < 0.1) return '<0.1%';
  if (v < 10) return `${(Math.round(v * 10) / 10).toFixed(1)}%`;
  return `${Math.round(v)}%`;
}

/** "43.1%": always one decimal (the result's painting label). */
export function pctFine(fraction: number): string {
  const v = Math.max(0, fraction) * 100;
  if (v > 0 && v < 0.1) return '<0.1%';
  return `${(Math.round(v * 10) / 10).toFixed(1)}%`;
}
