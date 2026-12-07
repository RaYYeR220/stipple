import { fieldLch } from './field';
import type { Pt } from './field';

const HUES: ReadonlyArray<readonly [number, string]> = [
  [0, 'pink'], [18, 'rose'], [30, 'red'], [50, 'orange'], [70, 'amber'], [95, 'yellow'],
  [118, 'lime'], [140, 'green'], [168, 'sea green'], [190, 'teal'], [212, 'cyan'], [235, 'azure'],
  [258, 'blue'], [280, 'indigo'], [298, 'violet'], [318, 'purple'], [338, 'magenta'], [360, 'pink'],
];

/** Deterministic colour name for a field point. */
export function nameColour(p: Pt): string {
  const [L, C, h] = fieldLch(p);
  let fam = 'pink';
  let best = 999;
  for (const [deg, n] of HUES) {
    const d = Math.abs(h - deg);
    if (d < best) {
      best = d;
      fam = n;
    }
  }
  const light = L > 0.88 ? 'pale ' : L > 0.76 ? 'light ' : L > 0.58 ? '' : L > 0.44 ? 'deep ' : 'dark ';
  const chroma = C < 0.05 ? 'muted ' : C > 0.22 ? 'vivid ' : '';
  return (light + chroma + fam).trim();
}
