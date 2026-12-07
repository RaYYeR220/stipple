import { dayIndex, dayLabel, dayStartMs } from '../../shared/day';
import { percentile } from '../../shared/score';
import type { CuePublic, DayLink, SlotResult, SlotVia, TodayResponse } from '../../shared/types';
import type { Pt } from '../../shared/field';
import type { Deps } from '../ports';
import { keys } from '../store/keys';
import {
  addToBoard,
  boardPercentile,
  crowd,
  dayCounts,
  getCue,
  getDay,
  getMeta,
  getOwnGuess,
  getProgress,
  markPlayed,
  putProgress,
  streak,
} from '../store/repo';
import type { CueRec, DayRec } from '../store/repo';
import { avatarFor, rememberUser } from './avatars';
import { CROWD_LIMIT } from './crowdView';
import { HttpError } from './errors';
import { applyFlair } from './flair';

export const SLOTS = 5;
/** What an author scores on their own cue while nobody has played it yet. */
export const AUTHOR_DEFAULT = 70;

/**
 * `up:{n}:{uid}`. A slot result is frozen once written (never rescored); `total` is written
 * once, when all five slots are resolved.
 */
export type Progress = { slots: (SlotResult | null)[]; total: number | null; done: boolean };

/** A day that exists and is open (not in the future), with its five cue records. */
export type DayCtx = { epoch: number; today: number; n: number; day: DayRec; cues: CueRec[] };

export async function loadDay(deps: Deps, n?: number): Promise<DayCtx> {
  if (n !== undefined && (!Number.isSafeInteger(n) || n < 1)) throw new HttpError(400, 'bad day');
  const { epoch } = await getMeta(deps.kv);
  if (epoch === undefined) throw new HttpError(404, 'no palette yet');
  const today = dayIndex(epoch, deps.now());
  const day = n ?? today;
  // A future day never opens early, even if its record exists.
  const rec = day >= 1 && day <= today ? await getDay(deps.kv, day) : undefined;
  if (!rec) throw new HttpError(404, `no palette for day ${day}`);
  if (rec.cueIds.length !== SLOTS) throw new Error(`day ${day} has ${rec.cueIds.length} cues`);
  const cues = await Promise.all(
    rec.cueIds.map(async (id) => {
      const c = await getCue(deps.kv, id);
      if (!c) throw new Error(`cue ${id} of day ${day} is missing`);
      return c;
    }),
  );
  return { epoch, today, n: day, day: rec, cues };
}

export async function loadProgress(deps: Deps, n: number, uid: string): Promise<Progress> {
  const p = await getProgress<Partial<Progress>>(deps.kv, n, uid);
  const slots = Array.from({ length: SLOTS }, (_, k) => p?.slots?.[k] ?? null);
  return { slots, total: p?.total ?? null, done: p?.done === true };
}

const result = (cue: CueRec, guess: Pt | null, match: number, pct: number | null, via: SlotVia): SlotResult => ({
  cueId: cue.id,
  guess,
  target: cue.pt,
  match,
  percentile: pct,
  via,
});

/** Percentile of `match` among everyone else's dots on the cue. */
export async function slotPercentile(deps: Deps, cueId: string, uid: string, match: number): Promise<number | null> {
  return percentile(match, (await crowd(deps.kv, cueId, CROWD_LIMIT, uid)).matches);
}

/**
 * A slot is resolved when the player already has a result for it: a stored one, their own cue
 * ('author': no dot, scores the crowd's mean match), or a dot already on the cue, real or late
 * ('play' if it was placed since this day opened, else 'fresh' from the Fresh round). Null = still to play.
 */
export async function resolveSlot(deps: Deps, dc: DayCtx, uid: string, k: number, stored: SlotResult | null): Promise<SlotResult | null> {
  if (stored) return stored;
  const cue = dc.cues[k]!;
  if (cue.authorId !== undefined && cue.authorId === uid) {
    return result(cue, null, cue.plays > 0 ? Math.round(cue.sumMatch / cue.plays) : AUTHOR_DEFAULT, null, 'author');
  }
  const g = await getOwnGuess(deps.kv, cue.id, uid);
  if (!g) return null;
  const via: SlotVia = g.ts >= dayStartMs(dc.epoch, dc.n) ? 'play' : 'fresh';
  return result(cue, g.pt, g.match, await slotPercentile(deps, cue.id, uid, g.match), via);
}

export async function resolveSlots(deps: Deps, dc: DayCtx, uid: string, p: Progress): Promise<(SlotResult | null)[]> {
  if (p.done) return p.slots;
  return Promise.all(dc.cues.map((_, k) => resolveSlot(deps, dc, uid, k, p.slots[k] ?? null)));
}

/**
 * Saves resolved slots (a slot already saved wins, so results never change) and completes the
 * day once all five are resolved: the total, plus the board entry and streak mark only when the
 * day is today. Those idempotent writes go before the progress write, so a crash in between is
 * repaired by the next call instead of losing the streak. Completing never makes a player: only
 * a real dot placed that day does (see submitGuess).
 */
export async function saveProgress(deps: Deps, dc: DayCtx, uid: string, slots: (SlotResult | null)[]): Promise<Progress> {
  const latest = await loadProgress(deps, dc.n, uid);
  if (latest.done) return latest;
  const merged = slots.map((s, k) => latest.slots[k] ?? s);
  const next: Progress = { slots: merged, total: null, done: false };
  const resolved = merged.filter((s): s is SlotResult => s !== null);
  if (resolved.length === SLOTS) {
    const total = resolved.reduce((sum, s) => sum + s.match, 0);
    if (dc.n === dc.today) await Promise.all([addToBoard(deps.kv, dc.n, uid, total), markPlayed(deps.kv, uid, dc.n)]);
    next.total = total;
    next.done = true;
  }
  if (JSON.stringify(next) !== JSON.stringify(latest)) await putProgress(deps.kv, dc.n, uid, next);
  // The streak just moved: refresh the flair of an opted-in player (never fails the guess).
  if (!latest.done && next.done && dc.n === dc.today) await applyFlair(deps, uid, deps.ctx().username);
  return next;
}

/** The day total against the other finishers on the day's board; null until done. */
export async function dayPercentile(deps: Deps, dc: DayCtx, uid: string, p: Progress): Promise<number | null> {
  return p.done && p.total !== null ? boardPercentile(deps.kv, dc.n, uid, p.total) : null;
}

export const postUrl = (subredditName: string, postId: string): string =>
  `https://www.reddit.com/r/${subredditName}/comments/${postId.replace(/^t3_/, '')}/`;

/** The current day and a link to its post, so an earlier day's post can point players to today's. */
export async function dayLink(deps: Deps, dc: DayCtx): Promise<DayLink> {
  const rec = dc.n === dc.today ? dc.day : await getDay(deps.kv, dc.today);
  return { today: dc.today, todayPostUrl: rec?.postId ? postUrl(deps.ctx().subredditName, rec.postId) : null };
}

export function cuePublic(c: CueRec): CuePublic {
  const pub: CuePublic = { id: c.id, text: c.text, source: c.source, tier: c.tier };
  if (c.source === 'community' && c.authorName !== undefined) pub.author = { name: c.authorName };
  return pub;
}

/** How long a moderator check is trusted for the Mod desk link. */
export const MOD_TTL_MS = 10 * 60_000;

/**
 * Whether to show the Mod desk link: Reddit's answer, cached 10 minutes in `u:{uid}` (`mod`,
 * `modAt`) so a page load is not a Reddit call. A failed check is false and caches nothing. The
 * mod desk itself always checks live.
 */
async function isModerator(deps: Deps, uid: string, username: string | undefined): Promise<boolean> {
  if (username === undefined) return false;
  try {
    const h = await deps.kv.hGetAll(keys.user(uid));
    const age = deps.now() - Number(h.modAt);
    if ((h.mod === '1' || h.mod === '0') && age >= 0 && age < MOD_TTL_MS) return h.mod === '1';
    const mod = await deps.reddit.isModerator(username);
    await deps.kv.hSet(keys.user(uid), { mod: mod ? '1' : '0', modAt: String(deps.now()) });
    return mod;
  } catch (e) {
    console.error('isModerator failed', e);
    return false;
  }
}

/** The day's public cues with each community author's cached snoovatar. */
async function publicCues(deps: Deps, cues: CueRec[]): Promise<CuePublic[]> {
  return Promise.all(
    cues.map(async (c) => {
      const pub = cuePublic(c);
      if (pub.author && c.authorId !== undefined) {
        const url = await avatarFor(deps, c.authorId, c.authorName);
        if (url !== undefined) pub.author.avatarUrl = url;
      }
      return pub;
    }),
  );
}

/** GET /api/today. Read-only for a logged-out viewer: cues and counts, never a result or a target. */
export async function getToday(deps: Deps, n?: number): Promise<TodayResponse> {
  const dc = await loadDay(deps, n);
  const { userId: uid, username } = deps.ctx();
  const [cues, link] = await Promise.all([publicCues(deps, dc.cues), dayLink(deps, dc)]);
  const head = { day: dc.n, label: dayLabel(dc.epoch, dc.n), cues, ...link };
  if (uid === undefined) {
    const counts = await dayCounts(deps.kv, dc.n);
    return { ...head, ...counts, results: new Array<null>(SLOTS).fill(null), total: null, percentile: null, streak: 0, loggedIn: false, isMod: false };
  }
  await rememberUser(deps);
  let p = await loadProgress(deps, dc.n, uid);
  let results = await resolveSlots(deps, dc, uid, p);
  // Every slot can be pre-filled with no guess left to play: complete the day here.
  if (!p.done && results.every((s) => s !== null)) {
    p = await saveProgress(deps, dc, uid, results);
    results = p.slots;
  }
  const [counts, st, pct, isMod] = await Promise.all([
    dayCounts(deps.kv, dc.n),
    streak(deps.kv, uid, dc.today),
    dayPercentile(deps, dc, uid, p),
    isModerator(deps, uid, username),
  ]);
  const res: TodayResponse = { ...head, ...counts, results, total: p.done ? p.total : null, percentile: pct, streak: st, loggedIn: true, isMod };
  if (username !== undefined) res.username = username;
  return res;
}
