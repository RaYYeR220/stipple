import { wrapX } from '../../shared/field';
import type { Pt } from '../../shared/field';
import type { CueSource, CueStatus, Tier } from '../../shared/types';
import type { Kv } from '../ports';
import { keys } from './keys';

export type CueRec = {
  id: string;
  text: string;
  hex: string;
  pt: Pt;
  tier: Tier;
  source: CueSource;
  status: CueStatus;
  authorId?: string;
  authorName?: string;
  plays: number;
  sumMatch: number;
  day?: number;
  createdAt: number;
  /** Integer sums scaled by SCALE; maintained by storeGuess. */
  sx?: number;
  sy?: number;
  sumY?: number;
};
export type DayRec = { n: number; postId?: string; commentId?: string; cueIds: string[]; createdAt: number };
export type Meta = { epoch?: number };

export const BIN_COLS = 64;
export const BIN_ROWS = 32;
const SCALE = 10_000;

// meta ------------------------------------------------------------------
export async function getMeta(kv: Kv): Promise<Meta> {
  const h = await kv.hGetAll(keys.meta);
  return h.epoch !== undefined ? { epoch: Number(h.epoch) } : {};
}
export async function setEpoch(kv: Kv, epoch: number): Promise<void> {
  await kv.hSet(keys.meta, { epoch: String(epoch) });
}

// days ------------------------------------------------------------------
export async function getDay(kv: Kv, n: number): Promise<DayRec | undefined> {
  const raw = await kv.get(keys.day(n));
  return raw ? (JSON.parse(raw) as DayRec) : undefined;
}
export async function putDay(kv: Kv, n: number, rec: DayRec): Promise<void> {
  await kv.set(keys.day(n), JSON.stringify(rec));
}

// cues ------------------------------------------------------------------
export async function getCue(kv: Kv, id: string): Promise<CueRec | undefined> {
  const h = await kv.hGetAll(keys.cue(id));
  if (h.text === undefined) return undefined;
  const rec: CueRec = {
    id,
    text: h.text,
    hex: h.hex ?? '',
    pt: { x: Number(h.px), y: Number(h.py) },
    tier: Number(h.tier) as Tier,
    source: h.source as CueSource,
    status: h.status as CueStatus,
    plays: Number(h.plays ?? 0),
    sumMatch: Number(h.sumMatch ?? 0),
    createdAt: Number(h.createdAt ?? 0),
    sx: Number(h.sx ?? 0),
    sy: Number(h.sy ?? 0),
    sumY: Number(h.sumY ?? 0),
  };
  if (h.authorId !== undefined) rec.authorId = h.authorId;
  if (h.authorName !== undefined) rec.authorName = h.authorName;
  if (h.day !== undefined) rec.day = Number(h.day);
  return rec;
}

/** Writes descriptive fields; counters are only initialised, never overwritten (safe for status updates). */
export async function putCue(kv: Kv, c: CueRec): Promise<void> {
  const f: Record<string, string> = {
    text: c.text,
    hex: c.hex,
    px: String(c.pt.x),
    py: String(c.pt.y),
    tier: String(c.tier),
    source: c.source,
    status: c.status,
    createdAt: String(c.createdAt),
  };
  if (c.authorId !== undefined) f.authorId = c.authorId;
  if (c.authorName !== undefined) f.authorName = c.authorName;
  if (c.day !== undefined) f.day = String(c.day);
  await kv.hSet(keys.cue(c.id), f);
  const k = keys.cue(c.id);
  await kv.hSetNX(k, 'plays', String(c.plays));
  await kv.hSetNX(k, 'sumMatch', String(c.sumMatch));
  await kv.hSetNX(k, 'sx', String(c.sx ?? 0));
  await kv.hSetNX(k, 'sy', String(c.sy ?? 0));
  await kv.hSetNX(k, 'sumY', String(c.sumY ?? 0));
}

/** Circular-mean centroid of all guesses; null when there are none. */
export function centroid(c: Pick<CueRec, 'plays' | 'sx' | 'sy' | 'sumY'>): Pt | null {
  if (c.plays <= 0) return null;
  const x = wrapX(Math.atan2(c.sy ?? 0, c.sx ?? 0) / (2 * Math.PI));
  return { x, y: (c.sumY ?? 0) / SCALE / c.plays };
}

// guesses ---------------------------------------------------------------
const f4 = (v: number) => v.toFixed(4);

export function binIndex(p: Pt): number {
  const col = Math.min(BIN_COLS - 1, Math.max(0, Math.floor(wrapX(p.x) * BIN_COLS)));
  const row = Math.min(BIN_ROWS - 1, Math.max(0, Math.floor(p.y * BIN_ROWS)));
  return row * BIN_COLS + col;
}

/** True if this uid had not guessed this cue yet. Counters only move when the claim succeeds. */
export async function storeGuess(kv: Kv, cueId: string, uid: string, pt: Pt, match: number, ts: number): Promise<boolean> {
  const won = await kv.hSetNX(keys.guesses(cueId), uid, `${f4(pt.x)},${f4(pt.y)},${Math.round(match)},${Math.round(ts)}`);
  if (won !== 1) return false;
  const k = keys.cue(cueId);
  const ang = 2 * Math.PI * pt.x;
  await Promise.all([
    kv.hIncrBy(k, 'plays', 1),
    kv.hIncrBy(k, 'sumMatch', Math.round(match)),
    kv.hIncrBy(k, 'sx', Math.round(Math.cos(ang) * SCALE)),
    kv.hIncrBy(k, 'sy', Math.round(Math.sin(ang) * SCALE)),
    kv.hIncrBy(k, 'sumY', Math.round(pt.y * SCALE)),
    kv.hIncrBy(keys.bins(cueId), String(binIndex(pt)), 1),
  ]);
  return true;
}

export type Crowd = { pts: Pt[]; matches: number[]; bins: number[] };

export async function crowd(kv: Kv, cueId: string, limit = 2000): Promise<Crowd> {
  const [all, binHash] = await Promise.all([kv.hGetAll(keys.guesses(cueId)), kv.hGetAll(keys.bins(cueId))]);
  const uids = Object.keys(all).sort();
  const step = uids.length > limit ? Math.ceil(uids.length / limit) : 1;
  const pts: Pt[] = [];
  const matches: number[] = [];
  for (let i = 0; i < uids.length; i += step) {
    const parts = (all[uids[i]!] ?? '').split(',');
    if (parts.length < 3) continue;
    pts.push({ x: Number(parts[0]), y: Number(parts[1]) });
    matches.push(Number(parts[2]));
  }
  const bins = new Array<number>(BIN_COLS * BIN_ROWS).fill(0);
  for (const [i, v] of Object.entries(binHash)) {
    const idx = Number(i);
    if (idx >= 0 && idx < bins.length) bins[idx] = Number(v);
  }
  return { pts, matches, bins };
}

// progress --------------------------------------------------------------
export async function getProgress<T = unknown>(kv: Kv, n: number, uid: string): Promise<T | undefined> {
  const raw = await kv.get(keys.progress(n, uid));
  return raw ? (JSON.parse(raw) as T) : undefined;
}
export async function putProgress(kv: Kv, n: number, uid: string, p: unknown): Promise<void> {
  await kv.set(keys.progress(n, uid), JSON.stringify(p));
}

// streak ----------------------------------------------------------------
export async function markPlayed(kv: Kv, uid: string, n: number): Promise<void> {
  await kv.zAdd(keys.streak(uid), { member: String(n), score: n });
}

/** Consecutive played days ending at n, or at n-1 when n isn't played yet; 0 otherwise. */
export async function streak(kv: Kv, uid: string, n: number): Promise<number> {
  const k = keys.streak(uid);
  let cur = (await kv.zScore(k, String(n))) !== undefined ? n : n - 1;
  const days = await kv.zRange(k, 0, cur, { by: 'score', reverse: false });
  const set = new Set(days.map((d) => d.score));
  let run = 0;
  while (set.has(cur)) {
    run++;
    cur--;
  }
  return run;
}
