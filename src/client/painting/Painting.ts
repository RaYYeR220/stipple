import type { Pt } from '../../shared/field';
import { watchVisible } from '../lib/visible';
import { lutCss } from './lut';
import './painting.css';

/**
 * The community painting: every revealed dot the subreddit has placed, each a small disc filled
 * with the field colour at its own position, so together they paint the field back in.
 *
 * Plain 2D canvases, colours from the CPU lookup (no WebGL: the feed card uses this too).
 * Motion, only while on screen and never with reduced motion:
 * - entrance: the older dots fill in, in the order they were placed, over 0.9 s;
 * - then the newest dots arrive one at a time, 4 a second, each a 300 ms fade with a hairline ring;
 * - then a very slow shimmer: the dots sit on a few layers whose opacity drifts by 0.1 on long,
 *   unequal periods (CSS, so it costs nothing per frame).
 */

export type PaintingOptions = {
  reduced: () => boolean;
  /** Fill in with the entrance and arrivals; false draws everything at once. */
  entrance?: boolean;
  /** After the entrance, the newest dots arrive one by one (default); false puts them in the entrance. */
  arrivals?: boolean;
  /**
   * Fit the band's height to where the dots are (default): their lightness range, with a margin and
   * at least 0.35 of the field, mapped to the full height. Hue always spans the full width.
   */
  fit?: boolean;
  /**
   * The host overhangs the area the field maps to by this many px on every side, so dots at the
   * edges are drawn whole and still line up exactly with marks drawn over the same area.
   */
  bleed?: number;
  /** Share (0..1) of the older dots drawn so far, for a count-up beside the painting. */
  onProgress?: (k: number) => void;
};

type Dot = { x: number; y: number; fill: string; layer: number; size: number };
type Ripple = { x: number; y: number; t: number };

const LAYERS = 2;
const ENTRANCE_MS = 900;
const ARRIVAL_GAP_MS = 250;
const ARRIVAL_MS = 300;
const RIPPLE_MS = 400;
const MAX_DPR = 1.5;
/** Per-dot size spread around the radius (deterministic), so the dots read as stipple, not confetti. */
const SIZE_SPREAD = 0.3;
const INK = '18,17,16';

const easeOut = (k: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, k)), 3);

function hash01(i: number): number {
  let x = Math.imul((i | 0) + 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

/** How many of the newest dots arrive one by one after the entrance. */
export function arrivals(n: number): number {
  if (n <= 0) return 0;
  return Math.min(n, Math.max(Math.min(n, 6), Math.min(40, Math.round(n * 0.1))));
}

/** Dot radius: 2.2 px for a dense painting up to 3.2 px when there are very few dots for the area. */
export function dotRadius(w: number, h: number, n: number): number {
  const spacing = Math.sqrt((w * h) / Math.max(1, n));
  return 2.2 + Math.min(1, Math.max(0, (spacing - 6) / 40));
}

/**
 * The lightness range the band shows: where the dots are, with a margin, at least `minSpan` of the
 * field, inside 0..1. Nobody places dots in rows nobody reads, so a fixed full range leaves them empty.
 */
export function fitRange(ys: readonly number[], margin = 0.05, minSpan = 0.35): [number, number] {
  if (ys.length === 0) return [0, 1];
  let lo = Math.min(...ys) - margin;
  let hi = Math.max(...ys) + margin;
  if (hi - lo < minSpan) {
    const mid = (lo + hi) / 2;
    lo = mid - minSpan / 2;
    hi = mid + minSpan / 2;
  }
  if (lo < 0) {
    hi = Math.min(1, hi - lo);
    lo = 0;
  }
  if (hi > 1) {
    lo = Math.max(0, lo - (hi - 1));
    hi = 1;
  }
  return [lo, hi];
}

export class Painting {
  private readonly layers: HTMLCanvasElement[] = [];
  private readonly over: HTMLCanvasElement;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private r = 2;
  private range: [number, number] = [0, 1];
  private dots: Dot[] = [];
  private mine: Pt[] = [];
  private landed: Pt[] = [];
  private ripples: Ripple[] = [];
  /** dots[0, stamped) are drawn into their layers. */
  private stamped = 0;
  /** The arrivals start here. */
  private tailFrom = 0;
  /** Time on screen since the entrance began (ms); -1 before it begins. */
  private elapsed = -1;
  private resumedAt = 0;
  private on = false;
  private raf = 0;
  private readonly stopWatch: () => void;
  private readonly ro: ResizeObserver;

  constructor(
    private readonly host: HTMLElement,
    private readonly opts: PaintingOptions,
  ) {
    for (let k = 0; k < LAYERS; k++) {
      const c = document.createElement('canvas');
      c.className = `paint-layer paint-layer-${k}`;
      c.setAttribute('aria-hidden', 'true');
      host.appendChild(c);
      this.layers.push(c);
    }
    this.over = document.createElement('canvas');
    this.over.className = 'paint-over';
    this.over.setAttribute('aria-hidden', 'true');
    host.appendChild(this.over);
    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe(host);
    this.stopWatch = watchVisible(host, (on) => this.visible(on));
  }

  /**
   * Every dot, oldest first. Replaces what was there and restarts the entrance. `include` are points
   * that will be drawn too (the player's own) and must fall inside the fitted range.
   */
  setPoints(points: readonly Pt[], include: readonly Pt[] = []): void {
    this.dots = points.map((p, i) => ({
      x: p.x,
      y: p.y,
      fill: lutCss(p.x, p.y),
      layer: Math.floor(hash01(i) * LAYERS),
      size: 1 - SIZE_SPREAD / 2 + SIZE_SPREAD * hash01(i * 7 + 3),
    }));
    this.range = this.opts.fit === false ? [0, 1] : fitRange([...points, ...include].map((p) => p.y));
    this.tailFrom = this.dots.length - (this.opts.arrivals === false ? 0 : arrivals(this.dots.length));
    this.stamped = 0;
    this.elapsed = -1;
    this.layout();
    if (this.on) this.begin();
  }

  /** The player's own dots, ringed on top. */
  setMine(mine: readonly Pt[] | null): void {
    this.mine = mine ? [...mine] : [];
    this.kick();
  }

  /** One of the player's dots arriving from elsewhere (the result's fly-in): ringed, with a ripple. */
  land(p: Pt): void {
    this.landed.push(p);
    if (!this.opts.reduced()) this.ripples.push({ x: p.x, y: p.y, t: performance.now() });
    this.kick();
  }

  /** Where a field point sits on screen (client px), for the fly-in. */
  clientPoint(p: Pt): [number, number] {
    const b = this.host.getBoundingClientRect();
    return [b.left + this.px(p.x), b.top + this.py(p.y)];
  }

  get radius(): number {
    return this.r;
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.ro.disconnect();
    this.stopWatch();
    for (const c of [...this.layers, this.over]) c.remove();
  }

  // ---- layout and time

  private px(x: number): number {
    const b = this.opts.bleed ?? 0;
    return b + x * Math.max(0, this.w - 2 * b);
  }

  private py(y: number): number {
    const inset = this.opts.bleed ?? this.r * (1 + SIZE_SPREAD / 2) + 1;
    const [lo, hi] = this.range;
    return inset + ((y - lo) / Math.max(1e-6, hi - lo)) * Math.max(0, this.h - 2 * inset);
  }

  private layout(): void {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const sized = w === this.w && h === this.h && dpr === this.dpr;
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.r = dotRadius(w, h, this.dots.length);
    for (const c of [...this.layers, this.over]) {
      if (!sized || c.width === 0) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
      const ctx = c.getContext('2d');
      ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx?.clearRect(0, 0, w, h);
    }
    // Redraw what was already settled; the entrance carries on from there.
    const upTo = this.stamped;
    this.stamped = 0;
    this.stamp(upTo);
    this.kick();
  }

  private visible(on: boolean): void {
    this.on = on;
    // On the canvases, not the host: the host's own classes may belong to a framework.
    for (const c of this.layers) c.classList.toggle('is-paused', !on);
    if (!on) {
      if (this.elapsed >= 0 && this.resumedAt) this.elapsed += performance.now() - this.resumedAt;
      this.resumedAt = 0;
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      return;
    }
    if (this.elapsed < 0) this.begin();
    else {
      this.resumedAt = performance.now();
      this.kick();
    }
  }

  private begin(): void {
    this.elapsed = 0;
    this.resumedAt = performance.now();
    this.kick();
  }

  private now(t: number): number {
    if (this.elapsed < 0) return -1;
    // A frame's timestamp can be a little older than the moment the clock (re)started.
    return this.elapsed + (this.resumedAt ? Math.max(0, t - this.resumedAt) : 0);
  }

  private kick(): void {
    if (this.raf || !this.w) return;
    this.raf = requestAnimationFrame((t) => {
      this.raf = 0;
      if (this.frame(t) && this.on) this.kick();
    });
  }

  // ---- drawing

  private still(): boolean {
    return this.opts.reduced() || this.opts.entrance === false;
  }

  /** Draws dots[stamped, upTo) into their layers. */
  private stamp(upTo: number): void {
    const end = Math.min(upTo, this.dots.length);
    if (end <= this.stamped) return;
    const ctxs = this.layers.map((c) => c.getContext('2d'));
    for (let k = this.stamped; k < end; k++) {
      const d = this.dots[k]!;
      const ctx = ctxs[d.layer];
      if (ctx) this.disc(ctx, d.x, d.y, this.r * d.size, d.fill);
    }
    this.stamped = end;
  }

  /** A filled disc at a field point, drawn again across the hue seam near the side edges. */
  private disc(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string): void {
    const X = this.px(x);
    const Y = this.py(y);
    const b = this.opts.bleed ?? 0;
    const span = this.w - 2 * b;
    ctx.fillStyle = fill;
    for (const dx of X - b < r ? [0, span] : X > b + span - r ? [0, -span] : [0]) {
      ctx.beginPath();
      ctx.arc(X + dx, Y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private ringed(ctx: CanvasRenderingContext2D, p: Pt): void {
    const X = this.px(p.x);
    const Y = this.py(p.y);
    const R = this.r + 2.6;
    ctx.beginPath();
    ctx.arc(X, Y, R, 0, Math.PI * 2);
    ctx.fillStyle = lutCss(p.x, p.y);
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#fff';
    ctx.beginPath();
    ctx.arc(X, Y, R + 1, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(${INK},.7)`;
    ctx.beginPath();
    ctx.arc(X, Y, R + 2.4, 0, Math.PI * 2);
    ctx.stroke();
  }

  /** One frame; true while something is still moving. */
  private frame(t: number): boolean {
    const n = this.dots.length;
    const time = this.now(t);
    let busy = false;
    if (time >= 0) {
      if (this.still()) {
        this.stamp(n);
        this.opts.onProgress?.(1);
      } else {
        const k = Math.min(1, time / ENTRANCE_MS);
        this.stamp(Math.floor(this.tailFrom * easeOut(k)));
        this.opts.onProgress?.(k);
        if (k < 1) busy = true;
        // Arrivals: one every 250 ms after the entrance; a dot settles into its layer once landed.
        const t0 = ENTRANCE_MS + 200;
        while (this.stamped >= this.tailFrom && this.stamped < n && time >= t0 + (this.stamped - this.tailFrom) * ARRIVAL_GAP_MS + ARRIVAL_MS) {
          this.stamp(this.stamped + 1);
        }
        if (this.stamped < n) busy = true;
      }
    }

    const ctx = this.over.getContext('2d');
    if (!ctx) return busy;
    ctx.clearRect(0, 0, this.w, this.h);
    if (time >= 0 && !this.still() && this.stamped >= this.tailFrom) {
      const t0 = ENTRANCE_MS + 200;
      for (let k = this.stamped; k < Math.min(n, this.stamped + 3); k++) {
        const a = easeOut((time - t0 - (k - this.tailFrom) * ARRIVAL_GAP_MS) / ARRIVAL_MS);
        if (a <= 0) continue;
        const d = this.dots[k]!;
        ctx.globalAlpha = a;
        this.disc(ctx, d.x, d.y, this.r * d.size * (0.6 + 0.4 * a), d.fill);
        ctx.globalAlpha = a * (1 - a);
        ctx.lineWidth = 1;
        ctx.strokeStyle = `rgba(${INK},.6)`;
        ctx.beginPath();
        ctx.arc(this.px(d.x), this.py(d.y), this.r + 5 * a, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    for (const p of this.mine) this.ringed(ctx, p);
    for (const p of this.landed) this.ringed(ctx, p);
    this.ripples = this.ripples.filter((r) => t - r.t < RIPPLE_MS);
    for (const r of this.ripples) {
      const q = (t - r.t) / RIPPLE_MS;
      ctx.globalAlpha = 1 - q;
      ctx.lineWidth = 1;
      ctx.strokeStyle = `rgba(${INK},.75)`;
      ctx.beginPath();
      ctx.arc(this.px(r.x), this.py(r.y), this.r + 4 + 16 * easeOut(q), 0, Math.PI * 2);
      ctx.stroke();
      busy = true;
    }
    ctx.globalAlpha = 1;
    return busy;
  }
}
