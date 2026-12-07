import { wrapX } from '../../shared/field';
import type { Pt } from '../../shared/field';

/** Smallest hue span a cloud shows, so a tight crowd isn't blown up. */
const MIN_SPAN = 0.12;
/** Room around the framed points. */
const MARGIN = 1.35;

const delta = (a: number, b: number) => wrapX(a - b + 0.5) - 0.5;

function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))]!;
}

/**
 * Where a cloud's window sits: around the target, the player's dot and the crowd's bulk (its 10th
 * to 90th percentiles; a stray outlier may fall outside), so nothing that matters is pinned to an
 * edge. Positions relative to the target; hue wraps.
 */
export function cloudFrame(target: Pt, guess: Pt | null, crowd: readonly Pt[], aspect: number): { cx: number; cy: number; sx: number; sy: number } {
  const xs = [0];
  const ys = [0];
  if (guess) {
    xs.push(delta(guess.x, target.x));
    ys.push(guess.y - target.y);
  }
  if (crowd.length) {
    const cx = crowd.map((p) => delta(p.x, target.x)).sort((a, b) => a - b);
    const cy = crowd.map((p) => p.y - target.y).sort((a, b) => a - b);
    xs.push(quantile(cx, 0.1), quantile(cx, 0.9));
    ys.push(quantile(cy, 0.1), quantile(cy, 0.9));
  }
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  const sx = Math.max(MIN_SPAN, (x1 - x0) * MARGIN, ((y1 - y0) * MARGIN) / aspect);
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, sx, sy: sx * aspect };
}
