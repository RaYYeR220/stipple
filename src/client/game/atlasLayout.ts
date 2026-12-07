/**
 * Atlas labels without overlaps. Each word's pin sits exactly where the crowd put it; its label
 * takes the first free spot around the pin (right, left, then above or below on either side),
 * heaviest words first. A word with no free spot keeps only its pin (its name shows when tapped).
 * Pure, no DOM.
 */

export type LabelIn = { id: string; ax: number; ay: number; w: number; h: number; weight: number };
export type LabelOut = { id: string; x: number; y: number; side: 'r' | 'l'; shown: boolean };

type Box = { x: number; y: number; w: number; h: number };

const GAP = 9;
const EDGE = 2;
const PIN = 5;

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export function layoutLabels(items: readonly LabelIn[], W: number, H: number): LabelOut[] {
  // Pins are fixed: no label may cover another word's pin.
  const pins: (Box & { id: string })[] = items.map((it) => ({ id: it.id, x: it.ax - PIN, y: it.ay - PIN, w: PIN * 2, h: PIN * 2 }));
  const placed: Box[] = [];
  const out = new Map<string, LabelOut>();
  const order = [...items].sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id));
  for (const it of order) {
    const { ax, ay, w, h } = it;
    const spots: [number, number, 'r' | 'l'][] = [
      [ax + GAP, ay - h / 2, 'r'],
      [ax - GAP - w, ay - h / 2, 'l'],
      [ax + GAP - 3, ay - h - 1, 'r'],
      [ax + GAP - 3, ay + 1, 'r'],
      [ax - GAP + 3 - w, ay - h - 1, 'l'],
      [ax - GAP + 3 - w, ay + 1, 'l'],
    ];
    let pick: LabelOut | null = null;
    for (const [x, y, side] of spots) {
      const box = { x, y, w, h };
      if (x < EDGE || y < EDGE || x + w > W - EDGE || y + h > H - EDGE) continue;
      if (placed.some((b) => overlaps(b, box))) continue;
      if (pins.some((p) => p.id !== it.id && overlaps(p, box))) continue;
      pick = { id: it.id, x, y, side, shown: true };
      placed.push(box);
      break;
    }
    out.set(it.id, pick ?? { id: it.id, x: ax + GAP, y: ay - h / 2, side: 'r', shown: false });
  }
  return items.map((it) => out.get(it.id)!);
}
