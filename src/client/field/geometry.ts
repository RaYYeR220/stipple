import { fieldLch, wrapX } from '../../shared/field';
import type { Pt } from '../../shared/field';

/** Pure layout and timing maths for the field, the loupe and the stipple-in. No DOM. */

export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export type Box = { left: number; top: number; width: number; height: number };

/** A client point inside `box` as a field point; x stays below 1 so it never wraps to 0. */
export function toField(clientX: number, clientY: number, box: Box): Pt {
  return {
    x: clamp((clientX - box.left) / Math.max(1, box.width), 0, 0.9999),
    y: clamp((clientY - box.top) / Math.max(1, box.height), 0, 1),
  };
}

/** A field point as a client point inside `box`. */
export function toClient(p: Pt, box: Box): [number, number] {
  return [box.left + p.x * box.width, box.top + p.y * box.height];
}

/** Light field colours take ink marks; dark ones take white (a contrast-adaptive outline). */
export function isLight(p: Pt): boolean {
  return fieldLch(p)[0] > 0.6;
}

export const INK_MARK = 'rgba(18,17,16,.6)';
export const WHITE_MARK = 'rgba(255,255,255,.7)';

export function markColour(p: Pt): string {
  return isLight(p) ? INK_MARK : WHITE_MARK;
}

export type LoupeIn = {
  /** Finger (or cursor) position, client px. */
  cx: number;
  cy: number;
  /** Loupe box size and the y of its disc centre inside the box. */
  w: number;
  h: number;
  anchorY: number;
  /** How far above the finger the disc centre sits. */
  offset: number;
  /** Viewport size. */
  vw: number;
  vh: number;
  margin?: number;
};

/**
 * Where the loupe box goes: its disc centred `offset` above the finger; near the top edge it
 * moves beside the finger instead (towards the middle of the screen), always on screen.
 */
export function loupePlacement(o: LoupeIn): { x: number; y: number; side: boolean } {
  const m = o.margin ?? 6;
  let x = o.cx - o.w / 2;
  let y = o.cy - o.offset - o.anchorY;
  let side = false;
  if (y < m) {
    side = true;
    y = o.cy - o.anchorY;
    x = o.cx > o.vw / 2 ? o.cx - o.offset - o.w / 2 : o.cx + o.offset - o.w / 2;
  }
  return {
    x: clamp(x, m, Math.max(m, o.vw - o.w - m)),
    y: clamp(y, m, Math.max(m, o.vh - o.h - m)),
    side,
  };
}

/** Keyboard step: one degree of hue / one lightness step, ten with Shift. Hue wraps, lightness clamps. */
export function nudge(p: Pt, dx: number, dy: number, big: boolean): Pt {
  const k = big ? 10 : 1;
  return { x: wrapX(p.x + (dx * k) / 360), y: clamp(p.y + (dy * k) / 130, 0, 1) };
}

export const STIPPLE_SPREAD_MS = 1200;
export const REDUCED_FADE_MS = 200;
export const REVEAL_FAILSAFE_MS = 3500;

/**
 * Stipple-in timing for the dot at `rank` of `n` (time order): it starts at 1200 ms × rank/n, so the
 * whole crowd lands within ~1.2 s whatever its size, and takes 180–260 ms. Reduced motion: every
 * dot fades in together over 200 ms.
 */
export function stippleTiming(rank: number, n: number, reduced: boolean): { delay: number; dur: number } {
  if (reduced) return { delay: 0, dur: REDUCED_FADE_MS };
  return { delay: n > 0 ? (STIPPLE_SPREAD_MS * rank) / n : 0, dur: 180 + ((rank * 37) % 81) };
}

/** Ease-out cubic. */
export const easeOut = (k: number): number => 1 - Math.pow(1 - clamp(k, 0, 1), 3);

const key = (p: Pt) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`;

/** Points of `next` that are not yet in `have`, counting repeats (two dots can share a spot). */
export function newPoints(have: Pt[], next: Pt[]): Pt[] {
  const counts = new Map<string, number>();
  for (const p of have) counts.set(key(p), (counts.get(key(p)) ?? 0) + 1);
  const out: Pt[] = [];
  for (const p of next) {
    const k = key(p);
    const c = counts.get(k) ?? 0;
    if (c > 0) counts.set(k, c - 1);
    else out.push(p);
  }
  return out;
}
