import { describe, expect, it } from 'vitest';
import type { Pt } from './field';
import { detectSplit } from './split';

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function blob(r: () => number, n: number, cx: number, cy: number, sigma: number): Pt[] {
  const gauss = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  return Array.from({ length: n }, () => ({
    x: (cx + gauss() * sigma + 1) % 1,
    y: Math.min(1, Math.max(0, cy + gauss() * sigma)),
  }));
}

describe('detectSplit', () => {
  it('finds two blobs', () => {
    const r = rng(7);
    const pts = [...blob(r, 60, 196 / 360, 0.51, 0.03), ...blob(r, 55, 248 / 360, 0.77, 0.03)];
    const s = detectSplit(pts);
    expect(s).not.toBeNull();
    expect(s!.shares[0]).toBeCloseTo(0.52, 1);
    expect(s!.shares[1]).toBeCloseTo(0.48, 1);
    expect(s!.shares[0]).toBeGreaterThanOrEqual(s!.shares[1]);
    expect(s!.names[0]).not.toBe(s!.names[1]);
  });
  it('returns null for one blob', () => {
    const pts = blob(rng(3), 120, 0.5, 0.5, 0.04);
    expect(detectSplit(pts)).toBeNull();
  });
  it('returns null for too few points', () => {
    const r = rng(5);
    const pts = [...blob(r, 6, 0.1, 0.3, 0.02), ...blob(r, 5, 0.6, 0.8, 0.02)];
    expect(pts.length).toBe(11);
    expect(detectSplit(pts)).toBeNull();
  });
});
