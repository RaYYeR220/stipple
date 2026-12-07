import { dayIndex } from '../../shared/day';
import type { Deps } from '../ports';
import { getDay, getMeta, putDay } from '../store/repo';

/** How many past days a deleted post is matched against. */
const SCAN_DAYS = 7;

/**
 * onPostDelete: if the post was one of ours, forget it and its sticky, so the day's palette stays
 * playable and a moderator can repost it from the menu (runDaily posts again when postId is missing).
 * Any other post is ignored.
 */
export async function onPostDeleted(deps: Deps, postId: string): Promise<{ day: number | null }> {
  const { epoch } = await getMeta(deps.kv);
  if (epoch === undefined) return { day: null };
  const today = dayIndex(epoch, deps.now());
  for (let n = today; n >= Math.max(1, today - SCAN_DAYS); n--) {
    const rec = await getDay(deps.kv, n);
    if (!rec || rec.postId !== postId) continue;
    await putDay(deps.kv, n, { n: rec.n, cueIds: rec.cueIds, createdAt: rec.createdAt });
    return { day: n };
  }
  return { day: null };
}
