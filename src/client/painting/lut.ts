import { wrapX } from '../../shared/field';
import { fieldPixels } from '../field/renderCPU';

/**
 * The field's colours as a cached 192 × 96 render. Painting a few thousand dots reads their colours
 * here instead of solving the gamut for each one; the field is smooth, so a bilinear read of this
 * grid is indistinguishable from the exact colour at dot size.
 */
export const LUT_W = 192;
export const LUT_H = 96;

let lut: Uint8ClampedArray<ArrayBuffer> | null = null;

export function fieldLut(): Uint8ClampedArray<ArrayBuffer> {
  lut ??= fieldPixels(LUT_W, LUT_H);
  return lut;
}

/** RGB of the field at (x, y), bilinear between pixel centres; hue wraps, lightness clamps. */
export function lutRgb(x: number, y: number): [number, number, number] {
  const d = fieldLut();
  const fx = wrapX(x) * LUT_W - 0.5;
  const fy = Math.min(LUT_H - 1, Math.max(0, y * LUT_H - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const xa = (x0 + LUT_W) % LUT_W;
  const xb = (x0 + 1) % LUT_W;
  const ya = y0;
  const yb = Math.min(LUT_H - 1, y0 + 1);
  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const a = d[(ya * LUT_W + xa) * 4 + c]! * (1 - tx) + d[(ya * LUT_W + xb) * 4 + c]! * tx;
    const b = d[(yb * LUT_W + xa) * 4 + c]! * (1 - tx) + d[(yb * LUT_W + xb) * 4 + c]! * tx;
    out[c] = Math.round(a * (1 - ty) + b * ty);
  }
  return out;
}

export function lutCss(x: number, y: number): string {
  const [r, g, b] = lutRgb(x, y);
  return `rgb(${r} ${g} ${b})`;
}
