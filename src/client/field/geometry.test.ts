import { describe, expect, it } from 'vitest';
import { fieldLch } from '../../shared/field';
import { INK_MARK, WHITE_MARK, loupePlacement, markColour, newPoints, nudge, stippleTiming, toClient, toField } from './geometry';

const box = { left: 10, top: 100, width: 200, height: 400 };

describe('toField / toClient', () => {
  it('maps the box corners and clamps outside points', () => {
    expect(toField(10, 100, box)).toEqual({ x: 0, y: 0 });
    expect(toField(110, 300, box)).toEqual({ x: 0.5, y: 0.5 });
    expect(toField(500, 900, box)).toEqual({ x: 0.9999, y: 1 });
    expect(toField(-50, -50, box)).toEqual({ x: 0, y: 0 });
  });

  it('round-trips', () => {
    const p = { x: 0.25, y: 0.75 };
    const [cx, cy] = toClient(p, box);
    expect(toField(cx, cy, box)).toEqual(p);
  });
});

describe('markColour', () => {
  it('uses ink on light colours and white on dark ones', () => {
    expect(markColour({ x: 0.3, y: 0.05 })).toBe(INK_MARK);
    expect(markColour({ x: 0.7, y: 0.95 })).toBe(WHITE_MARK);
    // the switch sits at L = 0.6
    for (const y of [0.1, 0.4, 0.6, 0.9]) expect(markColour({ x: 0.5, y })).toBe(fieldLch({ x: 0.5, y })[0] > 0.6 ? INK_MARK : WHITE_MARK);
  });
});

describe('loupePlacement', () => {
  const base = { w: 100, h: 130, anchorY: 80, offset: 96, vw: 390, vh: 844 };

  it('centres the disc above the finger', () => {
    const r = loupePlacement({ ...base, cx: 200, cy: 500 });
    expect(r.side).toBe(false);
    expect(r.x + 50).toBe(200);
    expect(r.y + 80).toBe(500 - 96);
  });

  it('keeps the loupe on screen at the side edges', () => {
    expect(loupePlacement({ ...base, cx: 5, cy: 500 }).x).toBe(6);
    expect(loupePlacement({ ...base, cx: 388, cy: 500 }).x).toBe(390 - 100 - 6);
  });

  it('moves beside the finger near the top, towards the middle', () => {
    const left = loupePlacement({ ...base, cx: 80, cy: 60 });
    expect(left.side).toBe(true);
    expect(left.x + 50).toBe(80 + 96);
    const right = loupePlacement({ ...base, cx: 300, cy: 60 });
    expect(right.x + 50).toBe(300 - 96);
  });

  it('never covers the finger point itself while above it', () => {
    const r = loupePlacement({ ...base, cx: 200, cy: 400 });
    expect(r.y + base.h).toBeLessThan(400);
  });
});

describe('nudge', () => {
  it('moves one step, ten with shift, wraps hue and clamps lightness', () => {
    expect(nudge({ x: 0.5, y: 0.5 }, 1, 0, false).x).toBeCloseTo(0.5 + 1 / 360);
    expect(nudge({ x: 0.5, y: 0.5 }, 0, 1, true).y).toBeCloseTo(0.5 + 10 / 130);
    expect(nudge({ x: 0.001, y: 0.5 }, -1, 0, false).x).toBeCloseTo(0.001 - 1 / 360 + 1);
    expect(nudge({ x: 0.5, y: 0.99 }, 0, 1, true).y).toBe(1);
    expect(nudge({ x: 0.5, y: 0.01 }, 0, -1, true).y).toBe(0);
  });
});

describe('stippleTiming', () => {
  it('spreads starts over 1.2 s whatever the crowd size, 180-260 ms per dot', () => {
    for (const n of [3, 40, 2000]) {
      let maxEnd = 0;
      for (let r = 0; r < n; r++) {
        const { delay, dur } = stippleTiming(r, n, false);
        expect(delay).toBeGreaterThanOrEqual(0);
        expect(delay).toBeLessThan(1200);
        expect(dur).toBeGreaterThanOrEqual(180);
        expect(dur).toBeLessThanOrEqual(260);
        maxEnd = Math.max(maxEnd, delay + dur);
      }
      expect(maxEnd).toBeLessThanOrEqual(1460);
    }
  });

  it('is a single 200 ms fade with reduced motion', () => {
    expect(stippleTiming(50, 100, true)).toEqual({ delay: 0, dur: 200 });
  });
});

describe('newPoints', () => {
  it('returns only the points not already shown, counting repeats', () => {
    const a = { x: 0.1, y: 0.2 };
    const b = { x: 0.3, y: 0.4 };
    const c = { x: 0.5, y: 0.6 };
    expect(newPoints([a, b], [a, b, c])).toEqual([c]);
    expect(newPoints([a], [a, a])).toEqual([a]);
    expect(newPoints([a, b], [b, a])).toEqual([]);
    expect(newPoints([], [a])).toEqual([a]);
  });
});
