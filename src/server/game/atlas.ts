import { dayIndex } from '../../shared/day';
import type { AtlasEntry } from '../../shared/types';
import type { Deps } from '../ports';
import { keys } from '../store/keys';
import { centroid, getCue, getMeta } from '../store/repo';
import { HttpError } from './errors';

export const ATLAS_CAP = 400;
/** A crowd needs this many dots before the Atlas trusts its centre over the target. */
export const ATLAS_MIN_PLAYS = 3;

/** GET /api/atlas: every featured cue from a past day, newest first, placed where the crowd put it. */
export async function atlas(deps: Deps): Promise<AtlasEntry[]> {
  const { epoch } = await getMeta(deps.kv);
  if (epoch === undefined) throw new HttpError(404, 'no palette yet');
  const today = dayIndex(epoch, deps.now());
  const rows = await deps.kv.zRange(keys.atlas, 0, -1, { by: 'rank' });
  // Today's cues stay out until tomorrow: the Atlas must never show a target early.
  const past = rows.filter((r) => r.score < today).reverse().slice(0, ATLAS_CAP);
  const out: AtlasEntry[] = [];
  for (const r of past) {
    const c = await getCue(deps.kv, r.member);
    if (!c) continue;
    const at = (c.plays >= ATLAS_MIN_PLAYS ? centroid(c) : null) ?? c.pt;
    const e: AtlasEntry = { cueId: c.id, text: c.text, at, target: c.pt, plays: c.plays, day: r.score };
    if (c.source === 'community' && c.authorName !== undefined) e.author = c.authorName;
    out.push(e);
  }
  return out;
}
