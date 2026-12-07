import { GLField } from './renderGL';
import { cpuSize, renderFieldCPU } from './renderCPU';

/**
 * The field is static, so every on-screen field is a plain 2D canvas holding a copy of one render.
 * A single offscreen WebGL2 context, shared by the whole page, does the rendering; screens and
 * rounds can mount and unmount freely without ever holding a context of their own.
 */

type Shared = { canvas: HTMLCanvasElement; gl: GLField | null };
let shared: Shared | null = null;

function renderer(): GLField | null {
  if (!shared) {
    const canvas = document.createElement('canvas');
    const gl = GLField.create(canvas);
    if (gl) {
      canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
      canvas.addEventListener('webglcontextrestored', () => gl.restore());
    }
    shared = { canvas, gl };
  }
  return shared.gl && !shared.gl.lost ? shared.gl : null;
}

/**
 * Paints the field into `target` for a `cssW` × `cssH` box at `dpr`: the shared GPU render copied
 * in at full resolution, or a low-res CPU render (upscaled by CSS) when WebGL2 is unavailable or lost.
 */
export function paintField(target: HTMLCanvasElement, cssW: number, cssH: number, dpr: number): void {
  const w = Math.max(1, Math.round(cssW * dpr));
  const h = Math.max(1, Math.round(cssH * dpr));
  const gl = renderer();
  const ctx = gl ? target.getContext('2d') : null;
  if (gl && ctx && gl.render(w, h)) {
    if (target.width !== w) target.width = w;
    if (target.height !== h) target.height = h;
    ctx.drawImage(gl.canvas, 0, 0);
    return;
  }
  renderFieldCPU(target, ...cpuSize(cssW, cssH));
}

/** Frees the shared context (page teardown, tests). The next paint creates a new one. */
export function releaseFieldRenderer(): void {
  shared?.gl?.dispose();
  shared = null;
}
