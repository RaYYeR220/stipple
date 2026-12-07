import { isoWeek } from '../../shared/day';
import type { Pt } from '../../shared/field';
import { deltaE, matchPct, percentile } from '../../shared/score';
import type { GuessRequest, GuessResponse, RealtimePing, SlotResult } from '../../shared/types';
import type { Deps, DotEvent } from '../ports';
import { keys } from '../store/keys';
import { addDayPlayer, incrDayDots, quantizePt, storeGuess, storeLateGuess, streak } from '../store/repo';
import type { CueRec } from '../store/repo';
import { rememberUser } from './avatars';
import { crowdSnapshot } from './crowdView';
import { HttpError } from './errors';
import { SLOTS, dayPercentile, loadDay, loadProgress, resolveSlot, resolveSlots, saveProgress } from './today';

/** Strict body check. x wraps around the hue circle; y must already be within 0..1. */
export function parseGuess(body: unknown): { day: number; slot: number; pt: Pt } {
  if (typeof body !== 'object' || body === null) throw new HttpError(400, 'expected { day, slot, x, y }');
  const { day, slot, x, y } = body as Record<string, unknown>;
  if (typeof day !== 'number' || !Number.isSafeInteger(day) || day < 1) throw new HttpError(400, 'day must be a positive integer');
  if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot >= SLOTS) throw new HttpError(400, `slot must be an integer 0..${SLOTS - 1}`);
  if (typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) throw new HttpError(400, 'x and y must be finite numbers');
  if (y < 0 || y > 1) throw new HttpError(400, 'y must be within 0..1');
  const pt = quantizePt({ x, y });
  if (!(pt.x >= 0 && pt.x < 1)) throw new HttpError(400, 'x must wrap into 0..1');
  return { day, slot, pt };
}

async function ping(deps: Deps, n: number, msg: RealtimePing): Promise<void> {
  try {
    await deps.realtime.send(`day_${n}`, msg);
  } catch (e) {
    // Live pings are a nicety; the stored guess is what counts.
    console.error(`realtime send to day_${n} failed`, e);
  }
}

/** A new same-day dot on a featured community cue earns its author the match, on this week's givers board. */
async function giverPoints(deps: Deps, cue: CueRec, uid: string, match: number): Promise<void> {
  if (cue.source !== 'community' || cue.authorId === undefined || cue.authorId === uid || match <= 0) return;
  try {
    await deps.kv.zIncrBy(keys.weekBoard(isoWeek(deps.now())), cue.authorId, match);
  } catch (e) {
    console.error('cuegiver points failed', e);
  }
}

/** Journeys telemetry for a newly placed dot; never fails the guess. */
async function track(deps: Deps, e: DotEvent): Promise<void> {
  if (!deps.telemetry) return;
  try {
    await deps.telemetry.dotPlaced(e);
  } catch (err) {
    console.error('journey telemetry failed', err);
  }
}

/**
 * POST /api/guess. One dot per player per cue, scored here and stored before its target is
 * revealed. A slot that is already resolved returns its stored result unchanged (no rescoring,
 * nothing counted twice). A dot on a past day (its targets are public by then) is a late dot:
 * scored for the player only and kept out of every crowd stat, counter and ping.
 * 401 logged out · 400 bad body · 404 no such open day · 409 out of order.
 */
export async function submitGuess(deps: Deps, req: GuessRequest): Promise<GuessResponse> {
  const uid = deps.ctx().userId;
  if (uid === undefined) throw new HttpError(401, 'log in to play');
  const { day, slot, pt } = parseGuess(req);
  await rememberUser(deps);
  const dc = await loadDay(deps, day);
  const slots = await resolveSlots(deps, dc, uid, await loadProgress(deps, dc.n, uid));
  const cue = dc.cues[slot]!;

  let placed: SlotResult | null = null;
  if (slots[slot] === null) {
    const open = slots.findIndex((s) => s === null);
    if (open < slot) throw new HttpError(409, `play slot ${open} first`);
    const match = matchPct(deltaE(pt, cue.pt));
    const mine: SlotResult = { cueId: cue.id, guess: pt, target: cue.pt, match, percentile: null, via: 'play' };
    if (dc.n < dc.today) {
      if (await storeLateGuess(deps.kv, cue.id, uid, pt, match, deps.now())) placed = mine;
    } else if (await storeGuess(deps.kv, cue.id, uid, pt, match, deps.now())) {
      placed = mine;
      const [dots] = await Promise.all([incrDayDots(deps.kv, dc.n), addDayPlayer(deps.kv, dc.n, uid)]);
      await giverPoints(deps, cue, uid, mine.match);
      await ping(deps, dc.n, { cueId: cue.id, day: dc.n, dots });
    }
  }

  const view = await crowdSnapshot(deps.kv, cue.id, uid);
  if (placed) {
    slots[slot] = { ...placed, percentile: percentile(placed.match, view.matches) };
  } else if (slots[slot] === null) {
    // A concurrent request stored this player's dot first: that stored dot is the answer.
    slots[slot] = await resolveSlot(deps, dc, uid, slot, null);
  }
  const saved = await saveProgress(deps, dc, uid, slots);
  const res = saved.slots[slot];
  if (!res) throw new Error(`slot ${slot} of day ${dc.n} did not resolve for ${uid}`);
  const [st, pct] = await Promise.all([
    streak(deps.kv, uid, dc.today),
    dayPercentile(deps, dc, uid, saved),
    placed ? track(deps, { day: dc.n, uid, slot, total: saved.done ? saved.total : null }) : undefined,
  ]);
  return { result: res, crowd: view.snap, total: saved.done ? saved.total : null, percentile: pct, streak: st };
}
