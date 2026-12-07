import type { Pt } from '../../shared/field';
import { fieldLch } from '../../shared/field';
import { fieldRgb8 } from './renderCPU';
import { REVEAL_FAILSAFE_MS, clamp, easeOut, markColour, stippleTiming } from './geometry';

/**
 * The overlay canvas over the field: crowd dots (with their stipple-in), live arrivals, the
 * target, the player's own dot and the press point.
 *
 * Every crowd dot is a window onto the field: a small disc filled with the field colour at its own
 * position. On a reveal the field itself fades to the ground and the windows stay, so the crowd
 * paints the colour back in. While the field shows under them (a peek) they take a
 * contrast-adaptive 1 px outline; on the ground only the palest get a faint ink edge.
 */

type Dot = { x: number; y: number; fill: string; line: string; pale: boolean; r: number; delay: number; dur: number; born?: number };
type Ripple = { x: number; y: number; t: number };
type Pair = { you: Pt | null; target: Pt };

export type CrowdStyle = {
  /** Crowd dot radius range (px): each dot gets one in [dotR, dotR + dotSpread]. */
  dotR: number;
  dotSpread: number;
  youR: number;
  targetR: number;
  /** px a crowd dot falls through while it lands */
  fall: number;
};

const DEFAULT_STYLE: CrowdStyle = { dotR: 2.4, dotSpread: 0.8, youR: 5.5, targetR: 7.5, fall: 10 };
const RING_MS = 450;
const LIVE_MS = 240;
const RIPPLE_MS = 400;
const INK = '#121110';
const INK_SOFT = 'rgba(18,17,16,.75)';
const WHITE = '#ffffff';

const css = (p: Pt) => {
  const [r, g, b] = fieldRgb8(p.x, p.y);
  return `rgb(${r} ${g} ${b})`;
};

function hash01(i: number): number {
  let x = Math.imul((i | 0) + 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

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
  private leaderFrom: number | null = null;
  private pairs: Pair[] = [];
  private outlined = false;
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
    this.leaderFrom = null;
    this.pairs = [];
    this.force = false;
    delete this.canvas.dataset.dots;
    this.kick();
  }

  setYou(p: Pt | null): void {
    this.you = p;
    this.kick();
  }

  /**
   * The point under a press: a small ring, and a hairline up to the loupe when `leaderFrom` (the
   * loupe's lower edge, in field px) is given.
   */
  setReticle(p: Pt | null, leaderFrom: number | null = null): void {
    this.reticle = p;
    this.leaderFrom = p ? leaderFrom : null;
    this.kick();
  }

  /** The field shows under the dots: give them their contrast-adaptive outline. */
  setOutlined(on: boolean): void {
    if (this.outlined === on) return;
    this.outlined = on;
    this.kick();
  }

  /** The target: a filled disc whose double ring draws itself in after `delay` ms (unless reduced). */
  setTarget(p: Pt | null, animate = true, delay = 0): void {
    this.target = p;
    this.ringStart = animate && !this.reduced() ? performance.now() + delay : -Infinity;
    this.kick();
  }

  /** Each target with the player's dot, joined by a hairline. */
  setPairs(pairs: Pair[]): void {
    this.pairs = pairs;
    this.kick();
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
      return this.dot(p, rank, t.delay, t.dur);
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
      const d = this.dot(p, this.dots.length, 0, 1);
      d.born = now;
      this.dots.push(d);
      if (!reduced) this.ripples.push({ x: p.x, y: p.y, t: now });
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

  private dot(p: Pt, i: number, delay: number, dur: number): Dot {
    const { dotR, dotSpread } = this.style;
    return {
      x: p.x,
      y: p.y,
      fill: css(p),
      line: markColour(p),
      pale: fieldLch(p)[0] > 0.84,
      r: dotR + dotSpread * hash01(i * 31 + Math.round(p.x * 977)),
      delay,
      dur,
    };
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
    const { fall } = this.style;
    const reduced = this.reduced();
    ctx.clearRect(0, 0, w, h);
    let busy = false;
    let landing = false;

    // Crowd: windows onto the field.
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
      const y = d.y * h - (reduced ? 0 : fall * (1 - e));
      const r = d.r * (0.6 + 0.4 * e);
      ctx.globalAlpha = e;
      this.seam(d.x * w, r + 1, (x) => {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = d.fill;
        ctx.fill();
        if (this.outlined) {
          ctx.lineWidth = 1;
          ctx.strokeStyle = d.line;
          ctx.stroke();
        } else if (d.pale) {
          ctx.lineWidth = 0.75;
          ctx.strokeStyle = 'rgba(18,17,16,.22)';
          ctx.stroke();
        }
      });
    }
    ctx.globalAlpha = 1;

    // Live ripples.
    this.ripples = this.ripples.filter((r) => t - r.t < RIPPLE_MS);
    for (const r of this.ripples) {
      const k = clamp((t - r.t) / RIPPLE_MS, 0, 1);
      ctx.globalAlpha = 1 - k;
      ctx.beginPath();
      ctx.arc(r.x * w, r.y * h, 3 + 14 * easeOut(k), 0, Math.PI * 2);
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(18,17,16,.7)';
      ctx.stroke();
      busy = true;
    }
    ctx.globalAlpha = 1;

    for (const pr of this.pairs) this.drawPair(ctx, pr);

    // Target: a filled disc with a white-then-ink double ring, drawn in clockwise from 12 o'clock.
    if (this.target) {
      const k = clamp((t - this.ringStart) / RING_MS, 0, 1);
      if (k < 1) busy = true;
      const { targetR } = this.style;
      const ty = this.target.y * h;
      const fill = css(this.target);
      this.seam(this.target.x * w, targetR + 4, (x) => this.drawTarget(ctx, x, ty, targetR, fill, k));
    }

    if (this.you) this.drawYou(ctx, this.you, this.style.youR);

    if (this.reticle) {
      const x = this.reticle.x * w;
      const y = this.reticle.y * h;
      ctx.strokeStyle = markColour(this.reticle);
      ctx.lineWidth = 1;
      if (this.leaderFrom !== null && this.leaderFrom < y - 12) {
        ctx.beginPath();
        ctx.moveTo(x, Math.max(0, this.leaderFrom));
        ctx.lineTo(x, y - 5);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(x, y, 3.5, 0, Math.PI * 2);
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

  private drawTarget(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string, k: number): void {
    if (k <= 0) return;
    ctx.globalAlpha = clamp(k * 1.6, 0, 1);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.globalAlpha = 1;
    const a0 = -Math.PI / 2;
    const a1 = a0 + Math.PI * 2 * easeOut(k);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, r + 1, a0, a1);
    ctx.strokeStyle = WHITE;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, r + 3, a0, a1);
    ctx.strokeStyle = INK;
    ctx.stroke();
  }

  /** The player's dot: filled, a 2 px white ring, a 1 px ink ring outside it. */
  private drawYou(ctx: CanvasRenderingContext2D, p: Pt, r: number): void {
    const y = p.y * this.h;
    const fill = css(p);
    this.seam(p.x * this.w, r + 4, (x) => {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = WHITE;
      ctx.beginPath();
      ctx.arc(x, y, r + 1, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 1;
      ctx.strokeStyle = INK_SOFT;
      ctx.beginPath();
      ctx.arc(x, y, r + 2.5, 0, Math.PI * 2);
      ctx.stroke();
    });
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
    const fill = css(pr.target);
    this.seam(tx, 10, (x) => this.drawTarget(ctx, x, ty, 6, fill, 1));
    if (pr.you) this.drawYou(ctx, pr.you, 4.5);
  }
}
