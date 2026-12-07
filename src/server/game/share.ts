import type { SlotResult } from '../../shared/types';
import type { Deps } from '../ports';
import { keys } from '../store/keys';
import { HttpError } from './errors';
import { loadDay, loadProgress } from './today';

const band = (m: number) => (m >= 90 ? '🟩' : m >= 70 ? '🟨' : m >= 40 ? '🟧' : '🟥');

export function shareText(n: number, total: number, matches: number[]): string {
  return `Stipple #${n} · ${total}/500\n${matches.map(band).join('')}`;
}

/**
 * POST /api/share: the player's score as a reply to the day's sticky comment, as them, once per day.
 * 401 · 400 day not complete / bad n · 409 no sticky yet or already shared.
 */
export async function share(deps: Deps, n: number): Promise<{ ok: true }> {
  const uid = deps.ctx().userId;
  if (uid === undefined) throw new HttpError(401, 'log in to share');
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1) throw new HttpError(400, 'bad day');
  const dc = await loadDay(deps, n);
  const p = await loadProgress(deps, n, uid);
  const slots = p.slots.filter((s): s is SlotResult => s !== null);
  if (!p.done || p.total === null || slots.length !== p.slots.length) throw new HttpError(400, 'finish the day first');
  const commentId = dc.day.commentId;
  if (!commentId) throw new HttpError(409, 'the daily thread is not ready yet');
  const field = `shared${n}`;
  if ((await deps.kv.hSetNX(keys.user(uid), field, '1')) !== 1) throw new HttpError(409, 'already shared');
  try {
    await deps.reddit.replyAsUser(commentId, shareText(n, p.total, slots.map((s) => s.match)));
  } catch (e) {
    await deps.kv.hDel(keys.user(uid), [field]);
    throw e;
  }
  return { ok: true };
}

/** POST /api/subscribe, only from its own button. */
export async function subscribe(deps: Deps): Promise<{ ok: true }> {
  if (deps.ctx().userId === undefined) throw new HttpError(401, 'log in to subscribe');
  await deps.reddit.subscribe();
  return { ok: true };
}
