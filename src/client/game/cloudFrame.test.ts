import { describe, expect, it } from 'vitest';
import { cloudFrame } from './cloudFrame';

const inside = (f: ReturnType<typeof cloudFrame>, dx: number, dy: number) =>
  Math.abs(dx - f.cx) <= f.sx / 2 && Math.abs(dy - f.cy) <= f.sy / 2;

describe('result cloud frame', () => {
  it('frames the target and a far-off dot together, so neither is pinned to an edge', () => {
    const t = { x: 0.3, y: 0.4 };
    const g = { x: 0.62, y: 0.8 };
    const crowd = Array.from({ length: 20 }, (_, k) => ({ x: 0.3 + (k % 5) * 0.004, y: 0.4 + Math.floor(k / 5) * 0.005 }));
    const f = cloudFrame(t, g, crowd, 0.3);
    expect(inside(f, 0, 0)).toBe(true);
    expect(inside(f, g.x - t.x, g.y - t.y)).toBe(true);
  });

  it('takes the short way round the hue circle', () => {
    const f = cloudFrame({ x: 0.98, y: 0.5 }, { x: 0.03, y: 0.5 }, [], 0.3);
    expect(f.sx).toBeLessThan(0.2);
  });

  it('keeps a minimum span for a tight crowd with the dot on target', () => {
    const f = cloudFrame({ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }, [{ x: 0.501, y: 0.5 }], 0.3);
    expect(f.sx).toBeCloseTo(0.12);
  });
});
