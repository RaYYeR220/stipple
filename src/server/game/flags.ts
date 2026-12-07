import type { Deps } from '../ports';
import { keys } from '../store/keys';
import { getCue } from '../store/repo';
import { HttpError } from './errors';

/** POST /api/flag. One flag per user; at `flagLimit` flags the cue leaves the pool for the mod desk. */
export async function flag(deps: Deps, cueId: string): Promise<{ flags: number; flagged: boolean }> {
  const uid = deps.ctx().userId;
  if (uid === undefined) throw new HttpError(401, 'log in to flag');
  if (typeof cueId !== 'string' || cueId === '' || cueId.length > 100) throw new HttpError(400, 'cueId must be a string');
  const cue = await getCue(deps.kv, cueId);
  if (!cue) throw new HttpError(404, 'no such cue');
  if (cue.status !== 'pending' && cue.status !== 'flagged') throw new HttpError(409, 'only fresh cues can be flagged');
  await deps.kv.hSetNX(keys.flags(cueId), uid, '1');
  const flags = await deps.kv.hLen(keys.flags(cueId));
  if (cue.status === 'flagged') return { flags, flagged: true };
  const { flagLimit } = await deps.reddit.settings();
  if (flags < flagLimit) return { flags, flagged: false };
  await deps.kv.hSet(keys.cue(cueId), { status: 'flagged' });
  await Promise.all([deps.kv.zRem(keys.poolPending, [cueId]), deps.kv.zAdd(keys.poolFlagged, { member: cueId, score: cue.createdAt })]);
  return { flags, flagged: true };
}
