import { dayIndex } from '../../shared/day';
import { fieldHex } from '../../shared/field';
import type { Pt } from '../../shared/field';
import { nameColour } from '../../shared/namer';
import { deltaE } from '../../shared/score';
import type { CueRequest, CueResponse, DealOption, DealResponse } from '../../shared/types';
import { validateCueText } from '../content/dictionary';
import type { Deps } from '../ports';
import { keys } from '../store/keys';
import { getCue, getDay, getMeta, putCue } from '../store/repo';
import { rememberUser } from './avatars';
import { HttpError } from './errors';

export const MAX_CUES_PER_DAY = 3;
export const MAX_DEALS_PER_DAY = 5;
export const TOKEN_TTL_MS = 3_600_000;
/** Cleanup only: counters are keyed by day, so logic never depends on this expiry. */
const COUNTER_TTL_S = 2 * 86_400;
const Y_MIN = 0.06;
const Y_MAX = 0.94;
const MIN_HUE_GAP = 0.15;
const MIN_TARGET_DE = 0.1;

type StoredToken = { pt: Pt; at: number };

function who(deps: Deps): string {
  const uid = deps.ctx().userId;
  if (uid === undefined) throw new HttpError(401, 'log in to leave a cue');
  return uid;
}

async function today(deps: Deps): Promise<number> {
  const { epoch } = await getMeta(deps.kv);
  if (epoch === undefined) throw new HttpError(404, 'no palette yet');
  return dayIndex(epoch, deps.now());
}

const hueGap = (a: number, b: number) => {
  const d = Math.abs(a - b);
  return Math.min(d, 1 - d);
};

async function todayTargets(deps: Deps, n: number): Promise<Pt[]> {
  const rec = await getDay(deps.kv, n);
  if (!rec) return [];
  const cues = await Promise.all(rec.cueIds.map((id) => getCue(deps.kv, id)));
  return cues.flatMap((c) => (c ? [c.pt] : []));
}

function randomPoint(): Pt {
  return { x: Math.round(Math.random() * 10_000) / 10_000 % 1, y: Math.round((Y_MIN + Math.random() * (Y_MAX - Y_MIN)) * 10_000) / 10_000 };
}

/** Three points: lightness within the safe band, hues >= 0.15 apart, each clear of today's targets. */
function pickOptions(targets: Pt[]): Pt[] {
  for (let attempt = 0; attempt < 2000; attempt++) {
    const chosen: Pt[] = [];
    for (let i = 0; i < 60 && chosen.length < 3; i++) {
      const p = randomPoint();
      if (targets.some((t) => deltaE(p, t) < MIN_TARGET_DE)) continue;
      if (chosen.some((c) => hueGap(c.x, p.x) < MIN_HUE_GAP)) continue;
      chosen.push(p);
    }
    if (chosen.length === 3) return chosen;
  }
  throw new Error('could not deal three colours');
}

const newToken = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 10)}`;

async function cuesToday(deps: Deps, n: number, uid: string): Promise<number> {
  return Number((await deps.kv.get(keys.cueDay(n, uid))) ?? 0);
}

/** POST /api/deal. Three colours to write a cue for; tokens carry their own createdAt (Redis TTL is cleanup only). */
export async function deal(deps: Deps): Promise<DealResponse> {
  const uid = who(deps);
  const n = await today(deps);
  const count = await deps.kv.incrBy(keys.dealCount(n, uid), 1);
  await deps.kv.expire(keys.dealCount(n, uid), COUNTER_TTL_S);
  if (count > MAX_DEALS_PER_DAY) {
    await deps.kv.incrBy(keys.dealCount(n, uid), -1);
    throw new HttpError(429, 'no more deals today');
  }
  const pts = pickOptions(await todayTargets(deps, n));
  const now = deps.now();
  // Drop stale tokens, keep recent ones (an earlier deal may still be open in another tab).
  const old = await deps.kv.hGetAll(keys.deal(uid));
  const stale = Object.entries(old).filter(([, v]) => now - (JSON.parse(v) as StoredToken).at > TOKEN_TTL_MS).map(([k]) => k);
  if (stale.length) await deps.kv.hDel(keys.deal(uid), stale);
  const options: DealOption[] = [];
  for (const pt of pts) {
    const token = newToken();
    await deps.kv.hSet(keys.deal(uid), { [token]: JSON.stringify({ pt, at: now } satisfies StoredToken) });
    options.push({ token, pt, hex: fieldHex(pt), name: nameColour(pt) });
  }
  await deps.kv.expire(keys.deal(uid), TOKEN_TTL_MS / 1000);
  return { options, cuesLeft: Math.max(0, MAX_CUES_PER_DAY - (await cuesToday(deps, n, uid))) };
}

/** POST /api/cue. 400 bad body · 401 logged out; every refusal of the cue itself is `{ ok: false, reason }`. */
export async function submitCue(deps: Deps, req: CueRequest): Promise<CueResponse> {
  const uid = who(deps);
  if (typeof req !== 'object' || req === null) throw new HttpError(400, 'expected { token, text }');
  const { token, text } = req as Record<string, unknown>;
  if (typeof token !== 'string' || token === '' || token.length > 100) throw new HttpError(400, 'token must be a string');
  if (typeof text !== 'string' || text.length > 200) throw new HttpError(400, 'text must be a string');
  const n = await today(deps);
  if ((await cuesToday(deps, n, uid)) >= MAX_CUES_PER_DAY) return { ok: false, reason: 'limit' };

  const raw = await deps.kv.hGet(keys.deal(uid), token);
  const tok = raw === undefined ? undefined : (JSON.parse(raw) as StoredToken);
  if (!tok || deps.now() - tok.at > TOKEN_TTL_MS) return { ok: false, reason: 'expired' };

  const check = validateCueText(text);
  if (!check.ok) return { ok: false, reason: check.reason };

  // Claim the token (single use) before anything is written.
  if ((await deps.kv.hDel(keys.deal(uid), [token])) !== 1) return { ok: false, reason: 'expired' };
  const used = await deps.kv.incrBy(keys.cueDay(n, uid), 1);
  await deps.kv.expire(keys.cueDay(n, uid), COUNTER_TTL_S);
  if (used > MAX_CUES_PER_DAY) {
    await deps.kv.incrBy(keys.cueDay(n, uid), -1);
    return { ok: false, reason: 'limit' };
  }
  const now = deps.now();
  const id = `u${now.toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  await putCue(deps.kv, {
    id,
    text: check.norm,
    hex: fieldHex(tok.pt),
    pt: tok.pt,
    tier: 2,
    source: 'community',
    status: 'pending',
    authorId: uid,
    authorName: deps.ctx().username ?? 'anon',
    plays: 0,
    sumMatch: 0,
    createdAt: now,
  });
  await Promise.all([deps.kv.zAdd(keys.poolPending, { member: id, score: now }), deps.kv.zAdd(keys.userCues(uid), { member: id, score: now })]);
  await rememberUser(deps);
  return { ok: true, cueId: id };
}
