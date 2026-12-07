import { describe, expect, it } from 'vitest';
import { nameColour } from './namer';

describe('nameColour', () => {
  it('names colours', () => {
    expect(nameColour({ x: 252 / 360, y: 0.4 / 0.65 })).toBe('deep blue');
    expect(nameColour({ x: 105 / 360, y: 0.05 / 0.65 })).toBe('pale yellow');
  });
});
