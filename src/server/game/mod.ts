import { fieldHex, fieldLab, nearestFieldPoint } from '../../shared/field';
import { hexToOklab } from '../../shared/colour';
import type { Tier } from '../../shared/types';
import type { ModCue, ModQueue } from '../../shared/types';
import { validateCueText } from '../content/dictionary';
import type { Deps } from '../ports';
import { keys } from '../store/keys';
import { getCue } from '../store/repo';
import type { CueRec } from '../store/repo';
import { HttpError } from './errors';

const QUEUE_SCAN = 200;
/** A house colour farther than this from the field is too grey / out of gamut for it. */
export const MAX_FIELD_DE = 0.06;
export type ModActionName = 'feature' | 'approve' | 'remove' | 'restore';
const ACTIONS: readonly string[] = ['feature', 'approve', 'remove', 'restore'];

async function requireMod(deps: Deps): Promise<void> {
  const { userId, username } = deps.ctx();
  if (userId === undefined || username === undefined) throw new HttpError(401, 'log in first');
  let ok = false;
  try {
    ok = await deps.reddit.isModerator(username);
  } catch (e) {
    console.error('isModerator failed', e);
  }
  if (!ok) throw new HttpError(403, 'moderators only');
}

async function modCue(deps: Deps, c: CueRec): Promise<ModCue> {
  return {
    id: c.id,
    text: c.text,
    hex: c.hex,
    author: c.authorName ?? 'house',
    plays: c.plays,
    mean: c.plays > 0 ? Math.round(c.sumMatch / c.plays) : null,
    flags: await deps.kv.hLen(keys.flags(c.id)),
  };
}

async function list(deps: Deps, key: string, status: CueRec['status']): Promise<ModCue[]> {
  const rows = await deps.kv.zRange(key, 0, QUEUE_SCAN - 1, { by: 'rank' });
  const out: ModCue[] = [];
  for (const { member } of rows) {
    const c = await getCue(deps.kv, member);
    if (c && c.status === status) out.push(await modCue(deps, c));
  }
  return out;
}

/** GET /api/mod/queue. */
export async function modQueue(deps: Deps): Promise<ModQueue> {
  await requireMod(deps);
  const [pending, flagged] = await Promise.all([list(deps, keys.poolPending, 'pending'), list(deps, keys.poolFlagged, 'flagged')]);
  return { pending, flagged };
}

/** POST /api/mod/action. */
export async function modAction(deps: Deps, req: { id: string; action: ModActionName }): Promise<{ ok: true }> {
  await requireMod(deps);
  if (typeof req !== 'object' || req === null) throw new HttpError(400, 'expected { id, action }');
  const { id, action } = req as Record<string, unknown>;
  if (typeof id !== 'string' || id === '' || id.length > 100) throw new HttpError(400, 'id must be a string');
  if (typeof action !== 'string' || !ACTIONS.includes(action)) throw new HttpError(400, `action must be one of ${ACTIONS.join(', ')}`);
  const c = await getCue(deps.kv, id);
  if (!c || c.source !== 'community') throw new HttpError(404, 'no such cue');
  const k = keys.cue(id);
  switch (action as ModActionName) {
    case 'approve':
      await deps.kv.hSet(k, { approved: '1' });
      break;
    case 'feature':
      if (c.status !== 'pending') throw new HttpError(409, 'only pending cues can be featured');
      await deps.kv.hSet(k, { approved: '1', forced: '1' });
      break;
    case 'remove':
      if (c.status === 'featured') throw new HttpError(409, 'this cue is already on a palette');
      await deps.kv.hSet(k, { status: 'removed' });
      await Promise.all([deps.kv.zRem(keys.poolPending, [id]), deps.kv.zRem(keys.poolFlagged, [id])]);
      break;
    case 'restore':
      if (c.status === 'featured') throw new HttpError(409, 'this cue is already on a palette');
      await deps.kv.hSet(k, { status: 'pending' });
      await deps.kv.del(keys.flags(id));
      await Promise.all([deps.kv.zAdd(keys.poolPending, { member: id, score: c.createdAt }), deps.kv.zRem(keys.poolFlagged, [id])]);
      break;
  }
  return { ok: true };
}

/** POST /api/mod/house: a custom house cue the daily assembler prefers for its tier. */
export async function modAddHouse(deps: Deps, req: { hex: string; text: string; tier: Tier }): Promise<{ id: string; hex: string }> {
  await requireMod(deps);
  if (typeof req !== 'object' || req === null) throw new HttpError(400, 'expected { hex, text, tier }');
  const { hex, text, tier } = req as Record<string, unknown>;
  if (typeof hex !== 'string' || !/^#?[0-9a-fA-F]{6}$/.test(hex)) throw new HttpError(400, 'hex must be #rrggbb');
  if (typeof text !== 'string') throw new HttpError(400, 'text must be a string');
  if (tier !== 1 && tier !== 2 && tier !== 3) throw new HttpError(400, 'tier must be 1, 2 or 3');
  const check = validateCueText(text);
  if (!check.ok) throw new HttpError(400, `cue text rejected: ${check.reason}`);
  const norm = hex.startsWith('#') ? hex : `#${hex}`;
  const pt = nearestFieldPoint(norm);
  const a = hexToOklab(norm);
  const b = fieldLab(pt);
  if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > MAX_FIELD_DE) throw new HttpError(400, 'too grey for the field');
  const id = `h${deps.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const stored = fieldHex(pt);
  await deps.kv.hSet(keys.bankCustom(id), { text: check.norm, hex: stored, px: String(pt.x), py: String(pt.y), tier: String(tier) });
  await deps.kv.zAdd(keys.bankCustomIdx, { member: id, score: deps.now() });
  return { id, hex: stored };
}
