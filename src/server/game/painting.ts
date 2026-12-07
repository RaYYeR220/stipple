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

/**
 * Folds a finished day's on-time dots (never late `cgl` dots) into the painting. Idempotent via a flag
 * claimed first and released if anything fails, so a retry folds the day exactly once.
 */
export async function foldDay(deps: Deps, n: number): Promise<{ folded: boolean }> {
  const { kv } = deps;
  const rec = await getDay(kv, n);
  if (!rec) return { folded: false };
  const flag = keys.paintFolded(n);
  if (!(await kv.set(flag, '1', { nx: true }))) return { folded: false };
  try {
    const counts = new Map<number, number>();
    const samples: Record<string, string> = {};
    let dots = 0;
    for (const id of rec.cueIds) {
      const c = await crowd(kv, id, CUE_SAMPLE);
      const all = c.n > c.pts.length ? await crowd(kv, id, Number.MAX_SAFE_INTEGER) : c;
      for (const p of all.pts) counts.set(cell(p), (counts.get(cell(p)) ?? 0) + 1);
      dots += all.n;
      samples[`${n}:${id}`] = encode(c.pts);
    }
    if (Object.keys(samples).length) await kv.hSet(keys.paintPts, samples);
    for (const [i, v] of counts) await kv.hIncrBy(keys.paintCov, String(i), v);
    await kv.incrBy(keys.paintDots, dots);
    await kv.incrBy(keys.paintDays, 1);
  } catch (e) {
    await kv.del(flag);
    throw e;
  }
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
  const [pts, cov, dots, days, mine] = await Promise.all([
    kv.hGetAll(keys.paintPts),
    kv.hGetAll(keys.paintCov),
    kv.get(keys.paintDots),
    kv.get(keys.paintDays),
    mineOf(deps, day),
  ]);
  // Public crowds only: a cue's dots join the painting once its day is over.
  const fields = Object.keys(pts)
    .map((f) => ({ f, n: Number(f.slice(0, f.indexOf(':'))) }))
    .filter((e) => e.n < today)
    .sort((a, b) => b.n - a.n || (a.f < b.f ? -1 : 1));
  const points: Pt[] = [];
  for (const { f } of fields) {
    if (points.length >= MAX_POINTS) break;
    points.push(...decode(pts[f]!).slice(0, MAX_POINTS - points.length));
  }
  const filled = Object.values(cov).filter((v) => Number(v) >= 1).length;
  return {
    points,
    coverage: Math.round((filled / (COV_COLS * COV_ROWS)) * 1000) / 1000,
    dots: Number(dots ?? 0),
    days: Number(days ?? 0),
    mine,
  };
}
