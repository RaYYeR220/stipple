import { wrapX } from '../../shared/field';
import { nameColour } from '../../shared/namer';
import { watchVisible } from '../lib/visible';
import { LUT_H, LUT_W, fieldLut, lutCss } from '../painting/lut';

/**
 * Before the painting has a single dot (the subreddit's first day), the card shows the bare field
 * instead: a rounded plate panning slowly through the hues, with a small loupe gliding over it and
 * naming the colour under it (the real namer, never invented dots). Still with reduced motion;
 * paused off screen.
 */

const PAN_MS = 110_000;
const FRAME_MS = 33;
const GHOST_D = 40;
const GHOST_LIFT = 52;

export class BareField {
  private readonly canvas: HTMLCanvasElement;
  private readonly ghost: HTMLDivElement;
  private readonly label: HTMLDivElement;
  private readonly strip: HTMLCanvasElement;
  private readonly stopWatch: () => void;
  private readonly ro: ResizeObserver;
  private w = 0;
  private h = 0;
  private raf = 0;
  private last = 0;
  private clock = 0;
  private resumedAt = 0;
  private lastName = '';

  constructor(
    private readonly host: HTMLElement,
    private readonly reduced: () => boolean,
  ) {
    host.classList.add('bare');
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'bare-field';
    this.ghost = document.createElement('div');
    this.ghost.className = 'ghost';
    this.label = document.createElement('div');
    this.label.className = 'ghost-name';
    host.append(this.canvas, this.ghost, this.label);

    // Two periods side by side, so a pan is a single seamless draw.
    this.strip = document.createElement('canvas');
    this.strip.width = LUT_W * 2;
    this.strip.height = LUT_H;
    const g = this.strip.getContext('2d');
    if (g) {
      const img = new ImageData(fieldLut(), LUT_W, LUT_H);
      g.putImageData(img, 0, 0);
      g.putImageData(img, LUT_W, 0);
    }
    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe(host);
    this.stopWatch = watchVisible(host, (on) => this.visible(on));
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.stopWatch();
    this.canvas.remove();
    this.ghost.remove();
    this.label.remove();
    this.host.classList.remove('bare');
  }

  private layout(): void {
    this.w = this.host.clientWidth;
    this.h = this.host.clientHeight;
    if (!this.w || !this.h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.canvas.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.draw(this.time(performance.now()));
  }

  private visible(on: boolean): void {
    if (on) {
      this.resumedAt = performance.now();
      this.kick();
    } else {
      if (this.resumedAt) this.clock += performance.now() - this.resumedAt;
      this.resumedAt = 0;
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  private time(now: number): number {
    return this.clock + (this.resumedAt ? now - this.resumedAt : 0);
  }

  private kick(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame((now) => {
      this.raf = 0;
      if (now - this.last >= FRAME_MS) {
        this.last = now;
        this.draw(this.time(now));
      }
      if (!this.reduced() && this.resumedAt) this.kick();
    });
  }

  private draw(t: number): void {
    const ctx = this.canvas.getContext('2d');
    const { w, h } = this;
    if (!ctx || !w || !h) return;
    const still = this.reduced();
    const off = still ? 0 : wrapX(t / PAN_MS);
    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.strip, off * LUT_W, 0, LUT_W, LUT_H, 0, 0, w, h);

    // The loupe ghost: a slow figure over the plate, naming the colour under its point.
    const u = still ? 0.3 : t / 1000;
    const gx = 0.5 + 0.36 * Math.sin(u * 0.19);
    const gy = 0.62 + 0.26 * Math.sin(u * 0.31 + 0.7);
    const X = gx * w;
    const Y = Math.min(h - 8, Math.max(GHOST_LIFT + GHOST_D / 2 + 6, gy * h));
    const disc = Y - GHOST_LIFT;
    const fx = wrapX(gx + off);
    const fy = Y / h;
    this.ghost.style.background = lutCss(fx, fy);
    this.ghost.style.transform = `translate3d(${(X - GHOST_D / 2).toFixed(1)}px, ${(disc - GHOST_D / 2).toFixed(1)}px, 0)`;
    const name = nameColour({ x: fx, y: fy });
    if (name !== this.lastName) {
      this.label.textContent = name;
      this.lastName = name;
    }
    const lw = this.label.offsetWidth;
    const right = X + GHOST_D / 2 + 10 + lw < w - 6;
    const lx = right ? X + GHOST_D / 2 + 10 : X - GHOST_D / 2 - 10 - lw;
    this.label.style.transform = `translate3d(${lx.toFixed(1)}px, ${(disc - 13).toFixed(1)}px, 0)`;

    ctx.strokeStyle = 'rgba(255,255,255,.95)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(X, disc + GHOST_D / 2 + 2);
    ctx.lineTo(X, Y - 5);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(X, Y, 3.5, 0, Math.PI * 2);
    ctx.stroke();
  }
}
