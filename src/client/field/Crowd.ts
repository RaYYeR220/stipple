import type { Pt } from '../../shared/field';
import { fieldRgb8 } from './renderCPU';
import { REVEAL_FAILSAFE_MS, clamp, easeOut, isLight, markColour, stippleTiming } from './geometry';

/**
 * The overlay canvas over the field: crowd dots (with their stipple-in), live arrivals, the
 * target's double ring, the player's own dot, the press reticle and result pairs.
 * Sizes and timings follow the field spec (dots 2.5-3.5 px, contrast-adaptive 1 px outline).
 */

type Dot = { x: number; y: number; fill: string; line: string; delay: number; dur: number; born?: number };
type Ripple = { x: number; y: number; line: string; t: number };
type Pair = { you: Pt | null; target: Pt };

export type CrowdStyle = {
  dotR: number;
  youR: number;
  ringR: number;
  /** px a crowd dot falls through while it lands */
  fall: number;
};

const DEFAULT_STYLE: CrowdStyle = { dotR: 1.5, youR: 6, ringR: 11, fall: 9 };
const RING_MS = 500;
const LIVE_MS = 240;
const RIPPLE_MS = 400;
const INK = 'rgba(18,17,16,.9)';
const WHITE = '#ffffff';

const css = (p: Pt) => {
  const [r, g, b] = fieldRgb8(p.x, p.y);
  return `rgb(${r} ${g} ${b})`;
};

export class CrowdLayer {
  private ctx: CanvasRenderingContext2D | null;
  private w = 0;
  private h = 0;
  private dots: Dot[] = [];
  private ripples: Ripple[] = [];
  private you: Pt | null = null;
  private target: Pt | null = null;
  private ringStart = 0;
  private reticle: Pt | null = null;
  private pairs: Pair[] = [];
  private t0 = 0;
  private raf = 0;
  private force = false;
  private failsafe: ReturnType<typeof setTimeout> | undefined;
  private onDone: (() => void) | null = null;
  private readonly style: CrowdStyle;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly reduced: () => boolean,
    style: Partial<CrowdStyle> = {},
  ) {
    this.ctx = canvas.getContext('2d');
    this.style = { ...DEFAULT_STYLE, ...style };
  }

  /** CSS size of the field; the canvas buffer follows at the device pixel ratio. */
  resize(w: number, h: number, dpr: number): void {
    this.w = w;
    this.h = h;
    this.canvas.width = Math.max(1, Math.round(w * dpr));
    this.canvas.height = Math.max(1, Math.round(h * dpr));
    this.ctx = this.canvas.getContext('2d');
    this.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    // A resize clears the buffer: repaint now, not a frame later.
    if (this.draw(performance.now())) this.kick();
  }

  get count(): number {
    return this.dots.length;
  }

  /** Everything off: no crowd, no marks, no pending callbacks. */
  clear(): void {
    clearTimeout(this.failsafe);
    this.onDone = null;
    this.dots = [];
    this.ripples = [];
    this.you = null;
    this.target = null;
    this.reticle = null;
    this.pairs = [];
    this.force = false;
    delete this.canvas.dataset.dots;
    this.redraw();
  }

  setYou(p: Pt | null): void {
    this.you = p;
    this.redraw();
  }

  setReticle(p: Pt | null): void {
    this.reticle = p;
    this.redraw();
  }

  /** The target's double ring; it draws itself in unless `animate` is false or motion is reduced. */
  setTarget(p: Pt | null, animate = true): void {
    this.target = p;
    this.ringStart = animate && !this.reduced() ? performance.now() : -Infinity;
    this.redraw();
  }

  /** Result view: each target ring with the player's dot, joined by a hairline. */
  setPairs(pairs: Pair[]): void {
    this.pairs = pairs;
    this.redraw();
  }

  /**
   * Lands a crowd in time order: dot k starts at 1200 ms × k/N and takes 180-260 ms. `instant` shows
   * the final state at once. A failsafe forces the final state after 3.5 s whatever the frame rate.
   */
  rain(points: Pt[], opts: { instant?: boolean; delay?: number; onDone?: () => void } = {}): void {
    const reduced = this.reduced();
    const n = points.length;
    this.dots = points.map((p, rank) => {
      const t = stippleTiming(rank, n, reduced);
      return { x: p.x, y: p.y, fill: css(p), line: markColour(p), delay: t.delay, dur: t.dur };
    });
    this.ripples = [];
    this.canvas.dataset.dots = String(this.dots.length);
    this.t0 = performance.now() + (opts.delay ?? 0);
    this.force = opts.instant === true;
    this.onDone = opts.onDone ?? null;
    clearTimeout(this.failsafe);
    if (!this.force) {
      this.failsafe = setTimeout(() => {
        this.force = true;
        this.kick();
      }, REVEAL_FAILSAFE_MS + (opts.delay ?? 0));
    }
    this.kick();
  }

  /** Live arrivals after the reveal: each lands as a fresh dot with a single 400 ms ripple. */
  add(points: Pt[]): void {
    const now = performance.now();
    const reduced = this.reduced();
    for (const p of points) {
      this.dots.push({ x: p.x, y: p.y, fill: css(p), line: markColour(p), delay: 0, dur: 1, born: now });
      if (!reduced) this.ripples.push({ x: p.x, y: p.y, line: markColour(p), t: now });
    }
    this.canvas.dataset.dots = String(this.dots.length);
    this.kick();
  }

  destroy(): void {
    clearTimeout(this.failsafe);
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.onDone = null;
  }

  private redraw(): void {
    this.kick();
  }

  private kick(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame((t) => {
      this.raf = 0;
      if (this.draw(t)) this.kick();
    });
  }

  /** Draws one frame; true while anything is still moving. */
  private draw(t: number): boolean {
    const ctx = this.ctx;
    if (!ctx || !this.w) return false;
    const { w, h } = this;
    const { dotR, fall } = this.style;
    const reduced = this.reduced();
    ctx.clearRect(0, 0, w, h);
    let busy = false;
    let landing = false;

    // Crowd.
    for (const d of this.dots) {
      let k: number;
      if (d.born !== undefined) k = clamp((t - d.born) / LIVE_MS, 0, 1);
      else if (this.force) k = 1;
      else k = clamp((t - this.t0 - d.delay) / d.dur, 0, 1);
      if (k < 1) {
        busy = true;
        if (d.born === undefined) landing = true;
      }
      if (k <= 0) continue;
      const e = easeOut(k);
      const x = d.x * w;
      const y = d.y * h - (reduced ? 0 : fall * (1 - e));
      ctx.globalAlpha = e;
      ctx.beginPath();
      ctx.arc(x, y, dotR, 0, Math.PI * 2);
      ctx.fillStyle = d.fill;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = d.line;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Live ripples.
    this.ripples = this.ripples.filter((r) => t - r.t < RIPPLE_MS);
    for (const r of this.ripples) {
      const k = clamp((t - r.t) / RIPPLE_MS, 0, 1);
      ctx.globalAlpha = 0.8 * (1 - k);
      ctx.beginPath();
      ctx.arc(r.x * w, r.y * h, 3 + 13 * easeOut(k), 0, Math.PI * 2);
      ctx.lineWidth = 1;
      ctx.strokeStyle = r.line;
      ctx.stroke();
      busy = true;
    }
    ctx.globalAlpha = 1;

    // Result pairs.
    for (const pr of this.pairs) this.drawPair(ctx, pr);

    // Target ring: ink under white, drawn in clockwise from 12 o'clock.
    if (this.target) {
      const k = clamp((t - this.ringStart) / RING_MS, 0, 1);
      if (k < 1) busy = true;
      const { ringR } = this.style;
      const ty = this.target.y * h;
      this.seam(this.target.x * w, ringR + 2, (x) => this.ring(x, ty, ringR, easeOut(k)));
    }

    if (this.you) this.drawYou(ctx, this.you, this.style.youR);

    if (this.reticle) {
      const x = this.reticle.x * w;
      const y = this.reticle.y * h;
      ctx.strokeStyle = markColour(this.reticle);
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const [x1, y1, x2, y2] of [
        [x - 11, y, x - 4, y],
        [x + 4, y, x + 11, y],
        [x, y - 11, x, y - 4],
        [x, y + 4, x, y + 11],
      ] as const) {
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
      }
      ctx.stroke();
    }

    if (!landing && this.onDone) {
      clearTimeout(this.failsafe);
      const cb = this.onDone;
      this.onDone = null;
      setTimeout(cb, 0);
    }
    return busy;
  }

  /** Hue wraps: a mark within `r` of a side edge is drawn again past the other edge. */
  private seam(x: number, r: number, draw: (x: number) => void): void {
    draw(x);
    if (x < r) draw(x + this.w);
    if (x > this.w - r) draw(x - this.w);
  }

  private ring(x: number, y: number, r: number, progress: number): void {
    const ctx = this.ctx;
    if (!ctx || progress <= 0) return;
    const a0 = -Math.PI / 2;
    const a1 = a0 + Math.PI * 2 * progress;
    ctx.beginPath();
    ctx.arc(x, y, r, a0, a1);
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, r, a0, a1);
    ctx.lineWidth = 2;
    ctx.strokeStyle = WHITE;
    ctx.stroke();
  }

  private drawYou(ctx: CanvasRenderingContext2D, p: Pt, r: number): void {
    const y = p.y * this.h;
    const fill = css(p);
    const outer = isLight(p) ? 'rgba(18,17,16,.55)' : 'rgba(255,255,255,.6)';
    this.seam(p.x * this.w, r + 4, (x) => this.dot(ctx, x, y, r, fill, outer));
  }

  private dot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string, outer: string): void {
    ctx.beginPath();
    ctx.arc(x, y, r + 2.5, 0, Math.PI * 2);
    ctx.lineWidth = 1;
    ctx.strokeStyle = outer;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = WHITE;
    ctx.stroke();
  }

  private drawPair(ctx: CanvasRenderingContext2D, pr: Pair): void {
    const { w, h } = this;
    const tx = pr.target.x * w;
    const ty = pr.target.y * h;
    if (pr.you) {
      const yx = pr.you.x * w;
      const yy = pr.you.y * h;
      // Hue is a circle: join the pair the short way round, through the side edges if needed.
      const dx = pr.target.x - pr.you.x;
      const wrap = Math.abs(dx) > 0.5 ? (dx > 0 ? -w : w) : 0;
      ctx.strokeStyle = markColour(pr.target);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(yx, yy);
      ctx.lineTo(tx + wrap, ty);
      if (wrap) {
        ctx.moveTo(yx - wrap, yy);
        ctx.lineTo(tx, ty);
      }
      ctx.stroke();
    }
    this.seam(tx, 10, (x) => this.ring(x, ty, 8, 1));
    if (pr.you) this.drawYou(ctx, pr.you, 5);
  }
}
