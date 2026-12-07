import { describe, expect, it } from 'vitest';
import { hexToOklab, linearSrgbToOklab, oklabToLinearSrgb, srgbDecode, srgbEncode } from './colour';

describe('colour', () => {
  it('oklab round-trips', () => {
    const [L, a, b] = linearSrgbToOklab(0.2, 0.5, 0.7);
    const [r, g, bl] = oklabToLinearSrgb(L, a, b);
    expect(r).toBeCloseTo(0.2, 4);
    expect(g).toBeCloseTo(0.5, 4);
    expect(bl).toBeCloseTo(0.7, 4);
  });
  it('srgb encode/decode invert', () => {
    expect(srgbDecode(srgbEncode(0.37))).toBeCloseTo(0.37, 6);
  });
  it('hexToOklab white and black', () => {
    expect(hexToOklab('#ffffff')[0]).toBeCloseTo(1, 3);
    expect(hexToOklab('#000000')[0]).toBeCloseTo(0, 3);
  });
});
