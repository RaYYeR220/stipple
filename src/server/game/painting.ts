import { wrapX } from '../../shared/field';
import type { Pt, PaintingResponse } from '../../shared/types';
import type { Deps } from '../ports';
import { keys } from '../store/keys';
import { crowd, getDay, getMeta } from '../store/repo';
import { dayIndex } from '../../shared/day';
import { HttpError } from './errors';
import { loadDay, loadProgress, resolveSlots } from './today';

export const COV_COLS = 96;
export const COV_ROWS = 48;
/** Sample kept per cue, and the most points one response carries. */
export const CUE_SAMPLE = 150;
export const MAX_POINTS = 3000;

const f3 = (v: number) => v.toFixed(3);

function cell(p: Pt): number {
  const col = Math.min(COV_COLS - 1, Math.max(0, Math.floor(wrapX(p.x) * COV_COLS)));
  const row = Math.min(COV_ROWS - 1, Math.max(0, Math.floor(p.y * COV_ROWS)));
  return row * COV_COLS + col;
}

const encode = (pts: Pt[]) => pts.map((p) => `${f3(p.x)},${f3(p.y)}`).join(';');
function decode(s: string): Pt[] {
  const out: Pt[] = [];
  for (const pair of s.split(';')) {
    const [x, y] = pair.split(',').map(Number);
    if (x !== undefined && y !== undefined && Number.isFinite(x) && Number.isFinite(y)) out.push({ x, y });
  }
  return out;
}

/** Deterministic stride sample of at most `limit` items, evenly spread. */
function spread<T>(xs: T[], limit: number): T[] {
  if (xs.length <= limit) return xs;
  return Array.from({ length: limit }, (_, i) => xs[Math.floor((i * xs.length) / limit)]!);
}

export async function isFolded(deps: Deps, n: number): Promise<boolean> {
  return (await deps.kv.hGet(keys.paintDays, String(n))) !== undefined;
}

/**
 * Folds a finished day's on-time dots (never late `cgl` dots) into the painting. Every write is an
 * overwrite of per-day data or a set-to-1 of a union cell, and the day is marked folded last, so a
 * retry after any partial failure converges to exact numbers.
 */
export async function foldDay(deps: Deps, n: number): Promise<{ folded: boolean }> {
  const { kv } = deps;
  const rec = await getDay(kv, n);
  if (!rec || (await isFolded(deps, n))) return { folded: false };
  const cells = new Set<number>();
  const samples: Record<string, string> = {};
  let dots = 0;
  for (const id of rec.cueIds) {
    const c = await crowd(kv, id, Number.MAX_SAFE_INTEGER);
    for (const p of c.pts) cells.add(cell(p));
    dots += c.n;
    // Same stride rule as crowd(): at most CUE_SAMPLE dots, evenly spaced.
    const step = c.pts.length > CUE_SAMPLE ? Math.ceil(c.pts.length / CUE_SAMPLE) : 1;
    samples[id] = encode(c.pts.filter((_, i) => i % step === 0));
  }
  if (Object.keys(samples).length) await kv.hSet(keys.paintPts(n), samples);
  if (cells.size) await kv.hSet(keys.paintCov, Object.fromEntries([...cells].map((i) => [String(i), '1'])));
  await kv.hSet(keys.paintDays, { [String(n)]: String(dots) });
  return { folded: true };
}

/** The requester's own five dots of a day, only once they have finished it. */
async function mineOf(deps: Deps, day?: number): Promise<Pt[] | null> {
  const uid = deps.ctx().userId;
  if (uid === undefined) return null;
  try {
    const dc = await loadDay(deps, day);
    const p = await loadProgress(deps, dc.n, uid);
    const slots = await resolveSlots(deps, dc, uid, p);
    if (slots.some((s) => s === null)) return null;
    return slots.map((s) => s?.guess).filter((g): g is Pt => g != null);
  } catch (e) {
    if (e instanceof HttpError) return null;
    throw e;
  }
}

export async function getPainting(deps: Deps, day?: number): Promise<PaintingResponse> {
  const { kv } = deps;
  if (day !== undefined && (!Number.isSafeInteger(day) || day < 1)) throw new HttpError(400, 'bad day');
  const { epoch } = await getMeta(kv);
  const today = epoch === undefined ? 0 : dayIndex(epoch, deps.now());
  const [daysHash, cov, mine] = await Promise.all([kv.hGetAll(keys.paintDays), kv.hGetAll(keys.paintCov), mineOf(deps, day)]);
  // Public crowds only: a cue's dots join the painting once its day is over.
  const folded = Object.keys(daysHash).map(Number).filter((n) => n < today).sort((a, b) => a - b);
  const perDay = Math.ceil(MAX_POINTS / Math.max(1, folded.length));
  const rows = await Promise.all(folded.map((n) => kv.hGetAll(keys.paintPts(n))));
  const points: Pt[] = [];
  rows.forEach((row) => {
    const day = Object.keys(row).sort().flatMap((id) => decode(row[id]!));
    points.push(...spread(day, perDay));
  });
  points.length = Math.min(points.length, MAX_POINTS);
  const filled = Object.values(cov).filter((v) => Number(v) >= 1).length;
  return {
    points,
    coverage: Math.round((filled / (COV_COLS * COV_ROWS)) * 1000) / 1000,
    dots: folded.reduce((t, n) => t + Number(daysHash[String(n)]), 0),
    days: folded.length,
    mine,
  };
}
