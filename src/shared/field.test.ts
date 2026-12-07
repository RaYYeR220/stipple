import { describe, expect, it } from 'vitest';
import { fieldHex, nearestFieldPoint } from './field';
import { deltaE } from './score';

describe('field', () => {
  it('maps points to known hex values', () => {
    expect(fieldHex({ x: 105 / 360, y: 0.05 / 0.65 })).toBe('#f0e33a');
    expect(fieldHex({ x: 0, y: 0 })).toBe('#fee8ee');
    expect(fieldHex({ x: 0.5, y: 1 })).toBe('#06362f');
  });

  it('nearestFieldPoint round-trips sampled points', () => {
    for (let i = 0; i < 20; i++) {
      const p = { x: (i * 0.137 + 0.03) % 1, y: 0.05 + ((i * 0.211) % 0.9) };
      expect(deltaE(nearestFieldPoint(fieldHex(p)), p)).toBeLessThan(0.01);
    }
  });
});
