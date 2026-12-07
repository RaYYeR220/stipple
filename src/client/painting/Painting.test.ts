import { describe, expect, it } from 'vitest';
import { dotRadius, fitRange } from './Painting';

describe('painting band', () => {
  it('fits the band to where the dots are, with a margin and a minimum span', () => {
    expect(fitRange([])).toEqual([0, 1]);
    const [lo, hi] = fitRange([0.2, 0.3, 0.6]);
    expect(lo).toBeCloseTo(0.15);
    expect(hi).toBeCloseTo(0.65);
    // a tight cluster still shows at least 0.35 of the field, centred on it
    const [a, b] = fitRange([0.5, 0.52]);
    expect(b - a).toBeCloseTo(0.35);
    expect((a + b) / 2).toBeCloseTo(0.51);
    // never past the field's ends
    const [c, d] = fitRange([0.01, 0.05]);
    expect(c).toBe(0);
    expect(d).toBeCloseTo(0.35);
    expect(fitRange([0, 1])).toEqual([0, 1]);
  });

  it('sizes dots by density: 2.2 px dense, 3.2 px sparse', () => {
    expect(dotRadius(358, 250, 3000)).toBeCloseTo(2.2);
    expect(dotRadius(358, 250, 20)).toBeCloseTo(3.2);
    const young = dotRadius(358, 250, 170);
    expect(young).toBeGreaterThan(2.2);
    expect(young).toBeLessThan(2.8);
  });
});
