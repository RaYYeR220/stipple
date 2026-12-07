import { fieldLab } from './field';
import type { Pt } from './field';

/** Perceptual (OKLab Euclidean) distance between two field points. Hue wraps. */
export function deltaE(a: Pt, b: Pt): number {
  const p = fieldLab(a);
  const q = fieldLab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** Score curve: JND ~0.02 -> ~96, same family ~80, wrong family < 30. */
export function matchPct(d: number, s = 0.16, p = 1.6): number {
  return Math.round(100 * Math.exp(-Math.pow(d / s, p)));
}

/** Share of others strictly below `mine`, x100 rounded; null if fewer than 3 others. */
export function percentile(mine: number, others: number[]): number | null {
  if (others.length < 3) return null;
  const below = others.filter((o) => o < mine).length;
  return Math.round((below / others.length) * 100);
}
