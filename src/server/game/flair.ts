import type { Deps } from '../ports';
import { keys } from '../store/keys';
import { getCue, streak } from '../store/repo';
import { dayIndex } from '../../shared/day';
import { getMeta } from '../store/repo';
import { HttpError } from './errors';

/** Number of the user's own cues that made a daily palette. */
async function featuredCount(deps: Deps, uid: string): Promise<number> {
  const rows = await deps.kv.zRange(keys.userCues(uid), 0, 199, { by: 'rank' });
  let n = 0;
  for (const { member } of rows) if ((await getCue(deps.kv, member))?.status === 'featured') n++;
  return n;
}

async function flairText(deps: Deps, uid: string): Promise<string> {
  const { epoch } = await getMeta(deps.kv);
  const st = epoch === undefined ? 0 : await streak(deps.kv, uid, dayIndex(epoch, deps.now()));
  const featured = await featuredCount(deps, uid);
  return `🔥 ${st}${featured > 0 ? ` · ✎ ${featured}` : ''}`;
}

/** Applies the flair for an opted-in user; every failure is logged, never thrown. */
export async function applyFlair(deps: Deps, uid: string, username: string | undefined): Promise<void> {
  try {
    if (username === undefined) return;
    if ((await deps.kv.hGet(keys.user(uid), 'flair')) !== '1') return;
    await deps.reddit.setUserFlair(username, await flairText(deps, uid));
  } catch (e) {
    console.error('flair failed', e);
  }
}

/** POST /api/flair. Stores the opt-in; when on, sets the flair now. */
export async function setFlair(deps: Deps, on: boolean): Promise<{ on: boolean }> {
  const { userId: uid, username } = deps.ctx();
  if (uid === undefined) throw new HttpError(401, 'log in first');
  if (typeof on !== 'boolean') throw new HttpError(400, 'on must be a boolean');
  await deps.kv.hSet(keys.user(uid), { flair: on ? '1' : '0' });
  if (on) await applyFlair(deps, uid, username);
  return { on };
}
