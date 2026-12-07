import { describe, expect, it } from 'vitest';
import { PAINT_COLS, PAINT_ROWS, paintCell } from '../../shared/painting';
import { cellsOf, coverageGain, pctFine, pctShort } from './coverage';
import { lutRgb } from './lut';
import { fieldRgb8 } from '../field/renderCPU';

const CELLS = PAINT_COLS * PAINT_ROWS;

describe('painting coverage', () => {
  it('maps points to grid cells, hue wrapping', () => {
    expect(paintCell({ x: 0, y: 0 })).toBe(0);
    expect(paintCell({ x: 1, y: 0 })).toBe(0);
    expect(paintCell({ x: 0.9999, y: 1 })).toBe(CELLS - 1);
    expect(cellsOf([{ x: 0.001, y: 0.001 }, { x: 0.002, y: 0.002 }]).size).toBe(1);
  });

  it('says what your dots add only when it has every dot', () => {
    const pts = [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.5 }];
    const gain = coverageGain(pts, 2, [{ x: 0.9, y: 0.9 }, { x: 0.1, y: 0.1 }]);
    expect(gain).toEqual({ before: 2 / CELLS, after: 3 / CELLS });
    // A sample (fewer points than dots): no claim.
    expect(coverageGain(pts, 40, [{ x: 0.9, y: 0.9 }])).toBeNull();
    // Nothing new: no claim.
    expect(coverageGain(pts, 2, [{ x: 0.1001, y: 0.1001 }])).toBeNull();
    expect(coverageGain(pts, 2, [])).toBeNull();
  });

  it('formats coverage for the card and the result', () => {
    expect(pctShort(0)).toBe('0%');
    expect(pctShort(0.0004)).toBe('<0.1%');
    expect(pctShort(0.042)).toBe('4.2%');
    expect(pctShort(0.391)).toBe('39%');
    expect(pctFine(0.431)).toBe('43.1%');
    expect(pctFine(0.0002)).toBe('<0.1%');
    expect(pctFine(0)).toBe('0.0%');
  });
});

describe('field colour lookup', () => {
  it('matches the exact field colour within a few levels', () => {
    for (const [x, y] of [
      [0.05, 0.1],
      [0.33, 0.5],
      [0.62, 0.8],
      [0.999, 0.97],
      [0.5, 0.02],
    ] as const) {
      const a = lutRgb(x, y);
      const b = fieldRgb8(x, y);
      for (let c = 0; c < 3; c++) expect(Math.abs(a[c]! - b[c]!)).toBeLessThanOrEqual(12);
    }
  });
});
