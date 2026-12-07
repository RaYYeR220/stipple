import { oklabToLinearSrgb, srgbEncode } from '../../shared/colour';
import { fieldLab } from '../../shared/field';

/** 8-bit sRGB of a field point (no rounding to hex, so it can fill ImageData directly). */
export function fieldRgb8(x: number, y: number): [number, number, number] {
  const [L, a, b] = fieldLab({ x, y });
  const lin = oklabToLinearSrgb(L, a, b);
  const to8 = (c: number) => Math.round(255 * Math.min(1, Math.max(0, srgbEncode(c))));
  return [to8(lin[0]), to8(lin[1]), to8(lin[2])];
}

/** The field as RGBA pixels, `w` × `h`, sampled at pixel centres (the same sampling as the shader). */
export function fieldPixels(w: number, h: number): Uint8ClampedArray<ArrayBuffer> {
  const d = new Uint8ClampedArray(new ArrayBuffer(w * h * 4));
  for (let j = 0; j < h; j++) {
    const y = (j + 0.5) / h;
    for (let i = 0; i < w; i++) {
      const [r, g, b] = fieldRgb8((i + 0.5) / w, y);
      const k = (j * w + i) * 4;
      d[k] = r;
      d[k + 1] = g;
      d[k + 2] = b;
      d[k + 3] = 255;
    }
  }
  return d;
}

/**
 * The field as a low-res ImageData, `w` × `h` pixels. Smooth enough to upscale with CSS: the field
 * has no edges. `pixels` reuses an earlier `fieldPixels(w, h)`.
 */
export function renderFieldCPU(canvas: HTMLCanvasElement, w: number, h: number, pixels?: Uint8ClampedArray<ArrayBuffer>): HTMLCanvasElement {
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.putImageData(new ImageData(pixels ?? fieldPixels(w, h), w, h), 0, 0);
  return canvas;
}

/** Resolution for the CPU fallback in the game: enough to look smooth, cheap enough to compute. */
export function cpuSize(cssW: number, cssH: number, max = 360): [number, number] {
  const scale = Math.min(1, max / Math.max(1, cssW, cssH));
  return [Math.max(2, Math.round(cssW * scale)), Math.max(2, Math.round(cssH * scale))];
}
