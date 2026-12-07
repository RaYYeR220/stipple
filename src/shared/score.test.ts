import { describe, expect, it } from 'vitest';
import { deltaE, matchPct, percentile } from './score';

describe('score', () => {
  it('matchPct curve', () => {
    expect(matchPct(0.02)).toBe(96);
    expect(matchPct(0.05)).toBe(86);
    expect(matchPct(0.1)).toBe(62);
    expect(matchPct(0.2)).toBe(24);
  });

  it('deltaE wraps around the hue seam', () => {
    expect(deltaE({ x: 0.99, y: 0.4 }, { x: 0.01, y: 0.4 })).toBeLessThan(0.05);
  });

  it('percentile', () => {
    expect(percentile(90, [10, 20])).toBeNull();
    expect(percentile(90, [10, 95, 50, 80])).toBe(75);
  });
});
