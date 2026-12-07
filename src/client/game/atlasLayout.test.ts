import { describe, expect, it } from 'vitest';
import { layoutLabels } from './atlasLayout';

const box = (o: { x: number; y: number }, w: number, h: number) => ({ x: o.x, y: o.y, w, h });
const overlap = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('atlas label layout', () => {
  it('puts a lone label to the right of its pin', () => {
    const [a] = layoutLabels([{ id: 'a', ax: 100, ay: 100, w: 60, h: 18, weight: 1 }], 400, 400);
    expect(a).toMatchObject({ side: 'r', shown: true });
    expect(a!.x).toBeGreaterThan(100);
  });

  it('flips left at the right edge', () => {
    const [a] = layoutLabels([{ id: 'a', ax: 380, ay: 100, w: 60, h: 18, weight: 1 }], 400, 400);
    expect(a).toMatchObject({ side: 'l', shown: true });
    expect(a!.x + 60).toBeLessThan(380);
  });

  it('never lets two shown labels overlap', () => {
    const items = Array.from({ length: 12 }, (_, k) => ({ id: `w${k}`, ax: 150 + (k % 3) * 6, ay: 150 + Math.floor(k / 3) * 5, w: 70, h: 18, weight: 12 - k }));
    const out = layoutLabels(items, 400, 400);
    const shown = out.filter((o) => o.shown).map((o) => box(o, 70, 18));
    for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) expect(overlap(shown[i]!, shown[j]!)).toBe(false);
    // the heaviest always keeps its label; a crowded word keeps only its pin
    expect(out[0]!.shown).toBe(true);
    expect(out.some((o) => !o.shown)).toBe(true);
  });
});
