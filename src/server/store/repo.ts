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
  /** Set by a moderator in the mod desk; only read when `requireApproval` is on. */
  approved?: boolean;
  /** Set by the mod desk's feature action: the next daily takes it regardless of minPlays. */
  forced?: boolean;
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
  if (h.approved !== undefined) rec.approved = h.approved === '1';
  if (h.forced === '1') rec.forced = true;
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
  if (c.approved !== undefined) f.approved = c.approved ? '1' : '0';
  if (c.forced) f.forced = '1';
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
const Q = 10_000;

/** Storage precision of a guess: 4 decimals, x wrapped into [0,1). Score the quantized point so stored data reproduces the match. */
export function quantizePt(p: Pt): Pt {
  // Wrap on the integer: wrapX itself adds float noise ((x % 1 + 1) % 1).
  const ix = Math.round(wrapX(p.x) * Q) % Q;
  return { x: ix / Q, y: Math.round(p.y * Q) / Q };
}

export function binIndex(p: Pt): number {
  const col = Math.min(BIN_COLS - 1, Math.max(0, Math.floor(wrapX(p.x) * BIN_COLS)));
  const row = Math.min(BIN_ROWS - 1, Math.max(0, Math.floor(p.y * BIN_ROWS)));
  return row * BIN_COLS + col;
}

export type StoredGuess = { pt: Pt; match: number; ts: number };

/** Parses a `cg:{id}` value `x,y,match,ts`; undefined when absent or malformed. */
function parseGuessRow(raw: string | undefined): StoredGuess | undefined {
  if (raw === undefined) return undefined;
  const [x, y, match, ts] = raw.split(',').map(Number);
  if (x === undefined || y === undefined || match === undefined) return undefined;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(match)) return undefined;
  return { pt: { x, y }, match, ts: ts !== undefined && Number.isFinite(ts) ? ts : 0 };
}

const guessRow = (q: Pt, match: number, ts: number) => `${f4(q.x)},${f4(q.y)},${Math.round(match)},${Math.round(ts)}`;

/** True if this uid had not guessed this cue yet. Counters only move when the claim succeeds. */
export async function storeGuess(kv: Kv, cueId: string, uid: string, pt: Pt, match: number, ts: number): Promise<boolean> {
  const q = quantizePt(pt);
  const won = await kv.hSetNX(keys.guesses(cueId), uid, guessRow(q, match, ts));
  if (won !== 1) return false;
  const k = keys.cue(cueId);
  const ang = 2 * Math.PI * q.x;
  await Promise.all([
    kv.hIncrBy(k, 'plays', 1),
    kv.hIncrBy(k, 'sumMatch', Math.round(match)),
    kv.hIncrBy(k, 'sx', Math.round(Math.cos(ang) * SCALE)),
    kv.hIncrBy(k, 'sy', Math.round(Math.sin(ang) * SCALE)),
    kv.hIncrBy(k, 'sumY', Math.round(q.y * SCALE)),
    kv.hIncrBy(keys.bins(cueId), String(binIndex(q)), 1),
  ]);
  return true;
}

/** This uid's stored guess on a cue, if any. */
export async function getGuess(kv: Kv, cueId: string, uid: string): Promise<StoredGuess | undefined> {
  return parseGuessRow(await kv.hGet(keys.guesses(cueId), uid));
}

/** A dot placed after its day ended: once-only like storeGuess, but no counter, bin or crowd sum moves. */
export async function storeLateGuess(kv: Kv, cueId: string, uid: string, pt: Pt, match: number, ts: number): Promise<boolean> {
  return (await kv.hSetNX(keys.lateGuesses(cueId), uid, guessRow(quantizePt(pt), match, ts))) === 1;
}
export async function getLateGuess(kv: Kv, cueId: string, uid: string): Promise<StoredGuess | undefined> {
  return parseGuessRow(await kv.hGet(keys.lateGuesses(cueId), uid));
}

export type OwnGuess = StoredGuess & { late: boolean };
/** The player's dot on a cue: the real (crowd) one first, else a late one. */
export async function getOwnGuess(kv: Kv, cueId: string, uid: string): Promise<OwnGuess | undefined> {
  const real = await getGuess(kv, cueId, uid);
  if (real) return { ...real, late: false };
  const late = await getLateGuess(kv, cueId, uid);
  return late ? { ...late, late: true } : undefined;
}

export type Crowd = {
  /** Deterministic sample (uid stride) of at most `limit` dots, oldest first. */
  pts: Pt[];
  /** Match of each sampled dot, aligned with `pts`. */
  matches: number[];
  /** 64x32 density counts over every counted dot. */
  bins: number[];
  /** Number of counted dots (all of them, not just the sample). */
  n: number;
  /** Sum of match over every counted dot. */
  sumMatch: number;
};

/** The crowd on a cue. `exclude` (the viewer's uid) is left out of every field. */
export async function crowd(kv: Kv, cueId: string, limit = 2000, exclude?: string): Promise<Crowd> {
  const [all, binHash] = await Promise.all([kv.hGetAll(keys.guesses(cueId)), kv.hGetAll(keys.bins(cueId))]);
  const rows: StoredGuess[] = [];
  let own: StoredGuess | undefined;
  let sumMatch = 0;
  for (const uid of Object.keys(all).sort()) {
    const g = parseGuessRow(all[uid]);
    if (!g) continue;
    if (uid === exclude) {
      own = g;
      continue;
    }
    rows.push(g);
    sumMatch += g.match;
  }
  const step = rows.length > limit ? Math.ceil(rows.length / limit) : 1;
  // Stable sort: equal timestamps keep uid order.
  const sample = rows.filter((_, i) => i % step === 0).sort((a, b) => a.ts - b.ts);
  const bins = new Array<number>(BIN_COLS * BIN_ROWS).fill(0);
  for (const [i, v] of Object.entries(binHash)) {
    const idx = Number(i);
    if (idx >= 0 && idx < bins.length) bins[idx] = Number(v);
  }
  if (own) {
    const i = binIndex(own.pt);
    bins[i] = Math.max(0, (bins[i] ?? 0) - 1);
  }
  return { pts: sample.map((g) => g.pt), matches: sample.map((g) => g.match), bins, n: rows.length, sumMatch };
}

// day counters ----------------------------------------------------------
/** True the first time uid is counted as a player of day n. */
export async function addDayPlayer(kv: Kv, n: number, uid: string): Promise<boolean> {
  return (await kv.hSetNX(keys.dayPlayers(n), uid, '1')) === 1;
}
export async function incrDayDots(kv: Kv, n: number): Promise<number> {
  return kv.incrBy(keys.dayDots(n), 1);
}
export async function dayCounts(kv: Kv, n: number): Promise<{ players: number; dots: number }> {
  const [players, dots] = await Promise.all([kv.hLen(keys.dayPlayers(n)), kv.get(keys.dayDots(n))]);
  return { players, dots: Number(dots ?? 0) };
}

// day leaderboard -------------------------------------------------------
export async function addToBoard(kv: Kv, n: number, uid: string, total: number): Promise<void> {
  await kv.zAdd(keys.board(n), { member: uid, score: total });
}

/**
 * Share of the other finishers on `lb:{n}` strictly below `total`, x100 rounded; null with fewer
 * than 3 others (same rule as shared `percentile`). Binary search over ranks: O(log n) one-member reads.
 */
export async function boardPercentile(kv: Kv, n: number, uid: string, total: number): Promise<number | null> {
  const k = keys.board(n);
  const [size, own] = await Promise.all([kv.zCard(k), kv.zScore(k, uid)]);
  const others = size - (own === undefined ? 0 : 1);
  if (others < 3) return null;
  // lo ends at the first rank whose score is >= total, i.e. the count strictly below.
  let lo = 0;
  let hi = size;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const [m] = await kv.zRange(k, mid, mid, { by: 'rank' });
    if (m !== undefined && m.score < total) lo = mid + 1;
    else hi = mid;
  }
  const below = lo - (own !== undefined && own < total ? 1 : 0);
  return Math.round((below / others) * 100);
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
