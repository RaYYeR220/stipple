import { fieldLab, wrapX } from './field';
import type { Pt } from './field';
import { nameColour } from './namer';

export type Split = { shares: [number, number]; centres: [Pt, Pt]; names: [string, string] };

const MIN_N = 12;
const MIN_SHARE = 0.25;
const MIN_CENTROID_DE = 0.12;
const MAX_INTRA_RATIO = 0.6;
const ITERATIONS = 10;

type Lab3 = readonly [number, number, number];
type Item = { pt: Pt; lab: Lab3 };

const dist = (a: Lab3, b: Lab3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function labMean(items: Item[]): Lab3 {
  let l = 0;
  let a = 0;
  let b = 0;
  for (const it of items) {
    l += it.lab[0];
    a += it.lab[1];
    b += it.lab[2];
  }
  const n = items.length;
  return [l / n, a / n, b / n];
}

/** Field-space centre: circular mean for hue (x), plain mean for lightness (y). */
function fieldCentre(items: Item[]): Pt {
  let s = 0;
  let c = 0;
  let y = 0;
  for (const { pt } of items) {
    s += Math.sin(2 * Math.PI * pt.x);
    c += Math.cos(2 * Math.PI * pt.x);
    y += pt.y;
  }
  return { x: wrapX(Math.atan2(s, c) / (2 * Math.PI)), y: y / items.length };
}

function meanIntra(items: Item[], centre: Lab3): number {
  return items.reduce((sum, it) => sum + dist(it.lab, centre), 0) / items.length;
}

export function detectSplit(points: Pt[]): Split | null {
  if (points.length < MIN_N) return null;
  const items: Item[] = points.map((pt) => ({ pt, lab: fieldLab(pt) }));

  // Seed at the two farthest points.
  let ca: Lab3 = items[0]!.lab;
  let cb: Lab3 = items[1]!.lab;
  let far = -1;
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const d = dist(items[i]!.lab, items[j]!.lab);
      if (d > far) {
        far = d;
        ca = items[i]!.lab;
        cb = items[j]!.lab;
      }
    }
  }

  let ga: Item[] = [];
  let gb: Item[] = [];
  for (let iter = 0; iter < ITERATIONS; iter++) {
    ga = [];
    gb = [];
    for (const it of items) (dist(it.lab, ca) <= dist(it.lab, cb) ? ga : gb).push(it);
    if (ga.length === 0 || gb.length === 0) return null;
    ca = labMean(ga);
    cb = labMean(gb);
  }

  const n = items.length;
  const sa = ga.length / n;
  const sb = gb.length / n;
  if (sa < MIN_SHARE || sb < MIN_SHARE) return null;

  const centreDe = dist(ca, cb);
  if (centreDe < MIN_CENTROID_DE) return null;
  if (meanIntra(ga, ca) > MAX_INTRA_RATIO * centreDe) return null;
  if (meanIntra(gb, cb) > MAX_INTRA_RATIO * centreDe) return null;

  const pa = fieldCentre(ga);
  const pb = fieldCentre(gb);
  return sa >= sb
    ? { shares: [sa, sb], centres: [pa, pb], names: [nameColour(pa), nameColour(pb)] }
    : { shares: [sb, sa], centres: [pb, pa], names: [nameColour(pb), nameColour(pa)] };
}
