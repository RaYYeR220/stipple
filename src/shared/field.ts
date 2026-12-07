import { cmax, hexToOklab, oklabToLinearSrgb, oklchToOklab, srgbEncode } from './colour';
import type { Lab, Rgb } from './colour';

export type Pt = { x: number; y: number };

export const FIELD = { HUE0: 0, L_TOP: 0.95, L_BOTTOM: 0.3, K: 0.92 } as const;

export function wrapX(x: number): number {
  return ((x % 1) + 1) % 1;
}

/** Field point -> [L, C, h]. x wraps (hue), y is clamped by the caller to 0..1. */
export function fieldLch(p: Pt): [number, number, number] {
  const h = (FIELD.HUE0 + 360 * wrapX(p.x)) % 360;
  const L = FIELD.L_TOP - p.y * (FIELD.L_TOP - FIELD.L_BOTTOM);
  return [L, FIELD.K * cmax(L, h), h];
}

export function fieldLab(p: Pt): Lab {
  const [L, C, h] = fieldLch(p);
  return oklchToOklab(L, C, h);
}

function fieldRgb(p: Pt): Rgb {
  const [L, a, b] = fieldLab(p);
  const [r, g, bl] = oklabToLinearSrgb(L, a, b);
  const to8 = (c: number) => Math.round(255 * Math.min(1, Math.max(0, srgbEncode(c))));
  return [to8(r), to8(g), to8(bl)];
}

export function fieldHex(p: Pt): string {
  return '#' + fieldRgb(p).map((v) => v.toString(16).padStart(2, '0')).join('');
}

const COARSE_X = 360;
const COARSE_Y = 130;
const REFINE_STEP = 0.002;

let coarse: Lab[] | null = null;

function coarseGrid(): Lab[] {
  if (coarse) return coarse;
  const grid: Lab[] = [];
  for (let j = 0; j <= COARSE_Y; j++) {
    for (let i = 0; i < COARSE_X; i++) {
      grid.push(fieldLab({ x: i / COARSE_X, y: j / COARSE_Y }));
    }
  }
  coarse = grid;
  return grid;
}

function dist2(a: Lab, b: Lab): number {
  return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
}

/** Project an arbitrary colour onto the field: nearest point by OKLab distance. */
export function nearestFieldPoint(hex: string): Pt {
  const target = hexToOklab(hex);
  const grid = coarseGrid();
  let bestIdx = 0;
  let bestD = Infinity;
  for (let k = 0; k < grid.length; k++) {
    const g = grid[k];
    if (!g) continue;
    const d = dist2(g, target);
    if (d < bestD) {
      bestD = d;
      bestIdx = k;
    }
  }
  let best: Pt = { x: (bestIdx % COARSE_X) / COARSE_X, y: Math.floor(bestIdx / COARSE_X) / COARSE_Y };

  // Local hill-climb at the refine step.
  for (let iter = 0; iter < 50; iter++) {
    let improved = false;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (dx === 0 && dy === 0) continue;
        const cand: Pt = {
          x: wrapX(best.x + dx * REFINE_STEP),
          y: Math.min(1, Math.max(0, best.y + dy * REFINE_STEP)),
        };
        const d = dist2(fieldLab(cand), target);
        if (d < bestD) {
          bestD = d;
          best = cand;
          improved = true;
        }
      }
    }
    if (!improved) break;
  }
  return best;
}
