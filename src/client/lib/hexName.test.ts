import { describe, expect, it } from 'vitest';
import { fieldHex } from '../../shared/field';
import { nameColour } from '../../shared/namer';
import { nameOfHex, pointOfHex } from './hexName';

describe('naming a field colour from its hex', () => {
  it('recovers the field point closely enough to name it', () => {
    for (const p of [
      { x: 0.12, y: 0.2 },
      { x: 0.45, y: 0.55 },
      { x: 0.7, y: 0.85 },
      { x: 0.93, y: 0.4 },
    ]) {
      const q = pointOfHex(fieldHex(p));
      expect(Math.abs(q.y - p.y)).toBeLessThan(0.02);
      expect(Math.min(Math.abs(q.x - p.x), 1 - Math.abs(q.x - p.x))).toBeLessThan(0.02);
      expect(nameOfHex(fieldHex(p))).toBe(nameColour(p));
    }
  });
});
