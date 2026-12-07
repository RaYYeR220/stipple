import { dayIndex } from '../../shared/day';
import { deltaE, matchPct } from '../../shared/score';
import type { FreshGuessRequest, FreshResponse, GuessResponse, SlotResult } from '../../shared/types';
import type { Deps } from '../ports';
import { keys } from '../store/keys';
import { getCue, getGuess, getMeta, quantizePt, storeGuess, streak } from '../store/repo';
import type { CueRec } from '../store/repo';
import { avatarFor, rememberUser } from './avatars';
import { crowdSnapshot } from './crowdView';
import { HttpError } from './errors';
import { cuePublic, slotPercentile } from './today';

/** Fresh cues stop collecting trial dots at this many plays. */
export const FRESH_MAX_PLAYS = 30;
/** Most pool entries looked at per call. */
export const POOL_SCAN = 200;

function who(deps: Deps): string {
  const uid = deps.ctx().userId;
  if (uid === undefined) throw new HttpError(401, 'log in to play');
  return uid;
}

async function eligible(deps: Deps, uid: string): Promise<CueRec[]> {
  const rows = await deps.kv.zRange(keys.poolPending, 0, POOL_SCAN - 1, { by: 'rank' });
  const out: CueRec[] = [];
  for (const { member } of rows) {
    const c = await getCue(deps.kv, member);
    if (!c || c.status !== 'pending' || c.authorId === uid || c.plays >= FRESH_MAX_PLAYS) continue;
    if ((await deps.kv.hGet(keys.flags(member), uid)) !== undefined) continue;
    if ((await getGuess(deps.kv, member, uid)) !== undefined) continue;
    out.push(c);
  }
  return out;
}

/** GET /api/fresh: the oldest pending cue this player can still try. */
export async function nextFresh(deps: Deps): Promise<FreshResponse> {
  const uid = who(deps);
  const list = await eligible(deps, uid);
  const [first] = list;
  if (!first) return { cue: null, remaining: 0 };
  const cue = cuePublic(first);
  if (cue.author && first.authorId !== undefined) {
    const url = await avatarFor(deps, first.authorId, first.authorName);
    if (url !== undefined) cue.author.avatarUrl = url;
  }
  return { cue, remaining: list.length - 1 };
}

function parse(body: unknown): { cueId: string; x: number; y: number } {
  if (typeof body !== 'object' || body === null) throw new HttpError(400, 'expected { cueId, x, y }');
  const { cueId, x, y } = body as Record<string, unknown>;
  if (typeof cueId !== 'string' || cueId === '' || cueId.length > 100) throw new HttpError(400, 'cueId must be a string');
  if (typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) throw new HttpError(400, 'x and y must be finite numbers');
  if (y < 0 || y > 1) throw new HttpError(400, 'y must be within 0..1');
  return { cueId, x, y };
}

/**
 * POST /api/fresh-guess. A normal stored dot on a pending cue (it is that cue's crowd and drives its
 * promotion); no day total, streak unchanged. A repeat returns the stored result, counted once.
 * 401 · 400 · 404 · 403 own cue · 409 not pending.
 */
export async function freshGuess(deps: Deps, req: FreshGuessRequest): Promise<GuessResponse> {
  const uid = who(deps);
  const { cueId, x, y } = parse(req);
  const cue = await getCue(deps.kv, cueId);
  if (!cue) throw new HttpError(404, 'no such cue');
  if (cue.authorId === uid) throw new HttpError(403, 'this is your own cue');
  if (cue.status !== 'pending') throw new HttpError(409, 'this cue is no longer in the fresh round');

  // A repeat returns the stored dot; a new dot must pass the same eligibility the listing applies.
  if ((await getGuess(deps.kv, cueId, uid)) === undefined) {
    if (cue.plays >= FRESH_MAX_PLAYS) throw new HttpError(409, 'this cue has enough dots');
    if ((await deps.kv.hGet(keys.flags(cueId), uid)) !== undefined) throw new HttpError(403, 'you flagged this cue');
    const pt = quantizePt({ x, y });
    await storeGuess(deps.kv, cueId, uid, pt, matchPct(deltaE(pt, cue.pt)), deps.now());
  }
  // The stored dot is the answer, whether this call or an earlier one placed it.
  const stored = await getGuess(deps.kv, cueId, uid);
  if (!stored) throw new Error(`fresh dot on ${cueId} did not store`);
  const result: SlotResult = {
    cueId,
    guess: stored.pt,
    target: cue.pt,
    match: stored.match,
    percentile: await slotPercentile(deps, cueId, uid, stored.match),
    via: 'fresh',
  };
  const { epoch } = await getMeta(deps.kv);
  const [view, st] = await Promise.all([
    crowdSnapshot(deps.kv, cueId, uid),
    epoch === undefined ? 0 : streak(deps.kv, uid, dayIndex(epoch, deps.now())),
  ]);
  await rememberUser(deps);
  return { result, crowd: view.snap, total: null, percentile: null, streak: st };
}
