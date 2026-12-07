import { dayIndex } from '../../shared/day';
import { detectSplit } from '../../shared/split';
import type { CrowdSnapshot } from '../../shared/types';
import type { Deps, Kv } from '../ports';
import { crowd, getCue, getDay, getMeta, getOwnGuess } from '../store/repo';
import type { CueRec } from '../store/repo';
import { HttpError } from './errors';

/** Most dots sent to the client per cue. */
export const CROWD_LIMIT = 2000;
/** detectSplit seeds in O(n²), so it sees at most this many dots. */
export const SPLIT_CAP = 600;

/** Every k-th item, k chosen so at most `cap` remain. Deterministic. */
export function strideSample<T>(xs: T[], cap: number): T[] {
  if (xs.length <= cap) return xs;
  const step = Math.ceil(xs.length / cap);
  return xs.filter((_, i) => i % step === 0);
}

/** `matches` are the sampled dots' scores, for percentiles against this same crowd. */
export type CrowdView = { snap: CrowdSnapshot; matches: number[] };

/** The crowd on a cue as one viewer sees it: `exclude` (their uid) is never part of it. */
export async function crowdSnapshot(kv: Kv, cueId: string, exclude?: string): Promise<CrowdView> {
  const c = await crowd(kv, cueId, CROWD_LIMIT, exclude);
  const snap: CrowdSnapshot = {
    n: c.n,
    points: c.pts,
    bins: c.bins,
    split: detectSplit(strideSample(c.pts, SPLIT_CAP)),
    mean: c.n > 0 ? Math.round(c.sumMatch / c.n) : null,
  };
  return { snap, matches: c.matches };
}

/**
 * A crowd gives its target away, so this fails closed: public only for a cue that ran in a past
 * daily (`day < today`) and is not back on today's palette. Everything else needs the viewer's
 * own dot or authorship.
 */
async function isPublic(deps: Deps, cue: CueRec): Promise<boolean> {
  if (cue.day === undefined) return false;
  const { epoch } = await getMeta(deps.kv);
  if (epoch === undefined) return false;
  const today = dayIndex(epoch, deps.now());
  if (cue.day >= today) return false;
  const rec = await getDay(deps.kv, today);
  return rec === undefined || !rec.cueIds.includes(cue.id);
}

export async function getCrowd(deps: Deps, cueId: string): Promise<CrowdSnapshot> {
  const cue = await getCue(deps.kv, cueId);
  if (!cue) throw new HttpError(404, 'no such cue');
  const uid = deps.ctx().userId;
  const own = uid !== undefined && (cue.authorId === uid || (await getOwnGuess(deps.kv, cueId, uid)) !== undefined);
  if (!own && !(await isPublic(deps, cue))) {
    throw uid === undefined ? new HttpError(401, 'log in and place your dot first') : new HttpError(403, 'place your dot first');
  }
  return (await crowdSnapshot(deps.kv, cueId, uid)).snap;
}
