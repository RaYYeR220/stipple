import { dayIndex, dayLabel, startOfUtcDay, weekdayTiers } from '../../shared/day';
import { deltaE } from '../../shared/score';
import type { Tier } from '../../shared/types';
import { bank } from '../content/bank';
import type { BankCue } from '../content/bank';
import type { Deps } from '../ports';
import { keys } from '../store/keys';
import { getDay, getMeta, putCue, putDay, setEpoch } from '../store/repo';
import type { CueRec } from '../store/repo';
import { STICKY_TEXT, dailyFallback, dailyTitle } from './copy';
import { MIN_DELTA_E, pickCommunity, recentAtlasTexts } from './promote';

const LOCK_SECONDS = 300;

type Plan = {
  cues: CueRec[];
  promoted: string[];
  bankUsed: { member: string; score: number }[];
};

const houseRec = (b: BankCue, id: string, n: number, now: number): CueRec => ({
  id,
  text: b.text,
  hex: b.hex,
  pt: b.pt,
  tier: b.tier,
  source: 'house',
  status: 'featured',
  plays: 0,
  sumMatch: 0,
  day: n,
  createdAt: now,
});

/** Decides the day's palette without writing anything. */
async function planPalette(deps: Deps, epoch: number, n: number): Promise<Plan> {
  const slots = weekdayTiers(epoch, n);
  const now = deps.now();
  const tierSet = [...new Set(slots)] as Tier[];
  const community = await pickCommunity(deps, n, 3, tierSet);
  const chosen: (CueRec | undefined)[] = slots.map(() => undefined);
  const promoted: string[] = [];

  for (const [i, t] of slots.entries()) {
    const k = community.findIndex((c) => c.tier === t);
    if (k < 0) continue;
    const [c] = community.splice(k, 1);
    if (!c) continue;
    chosen[i] = { ...c, status: 'featured', day: n };
    promoted.push(c.id);
  }

  const recent = await recentAtlasTexts(deps, n);
  const taken = () => chosen.filter((c): c is CueRec => c !== undefined);
  const texts = new Set(taken().map((c) => c.text.toLowerCase()));
  const near = (b: BankCue) => taken().some((c) => deltaE(c.pt, b.pt) < MIN_DELTA_E);
  const fresh = (b: BankCue) => !near(b) && !texts.has(b.text) && !recent.has(b.text);

  const usedRows = await deps.kv.zRange(keys.bankUsed, 0, -1, { by: 'rank' });
  const used = new Set(usedRows.map((r) => r.member));
  const bankUsed: Plan['bankUsed'] = [];
  const byId = new Map(bank.map((b) => [b.id, b]));

  for (const [i, t] of slots.entries()) {
    if (chosen[i]) continue;
    const tierBank = bank.filter((b) => b.tier === t);
    let pick = tierBank.find((b) => !used.has(b.id) && fresh(b));
    let reuse = false;
    if (!pick) {
      // Least recently used first; usedRows is ordered by day used ascending.
      const lru = usedRows.map((r) => byId.get(r.member)).filter((b): b is BankCue => b !== undefined && b.tier === t);
      pick = lru.find(fresh) ?? tierBank.find((b) => !used.has(b.id) && !near(b)) ?? lru.find((b) => !near(b)) ?? tierBank.find((b) => !used.has(b.id)) ?? lru[0];
      reuse = pick !== undefined && used.has(pick.id);
    }
    if (!pick) throw new Error(`no bank cue available for tier ${t}`);
    chosen[i] = houseRec(pick, reuse ? `${pick.id}~${n}` : pick.id, n, now);
    texts.add(pick.text);
    used.add(pick.id);
    bankUsed.push({ member: pick.id, score: n });
  }

  const cues = taken();
  return { cues: cues.sort((a, b) => a.tier - b.tier), promoted, bankUsed };
}

/** Persists a plan. Cues are saved before the day record (R9). */
async function commitPlan(deps: Deps, n: number, plan: Plan): Promise<void> {
  for (const c of plan.cues) {
    await putCue(deps.kv, c);
    await deps.kv.zAdd(keys.atlas, { member: c.id, score: n });
  }
  if (plan.promoted.length) await deps.kv.zRem(keys.poolPending, plan.promoted);
  if (plan.bankUsed.length) await deps.kv.zAdd(keys.bankUsed, ...plan.bankUsed);
}

async function epochOf(deps: Deps): Promise<number> {
  const { epoch } = await getMeta(deps.kv);
  if (epoch !== undefined) return epoch;
  const e = startOfUtcDay(deps.now());
  await setEpoch(deps.kv, e);
  return e;
}

/** Assembles and saves day n's palette; returns the cue ids in slot order. */
export async function assemblePalette(deps: Deps, n: number): Promise<string[]> {
  const plan = await planPalette(deps, await epochOf(deps), n);
  await commitPlan(deps, n, plan);
  return plan.cues.map((c) => c.id);
}

export async function runDaily(deps: Deps): Promise<{ day: number; created: boolean }> {
  const epoch = await epochOf(deps);
  const n = dayIndex(epoch, deps.now());
  if ((await getDay(deps.kv, n))?.postId) return { day: n, created: false };

  const lock = keys.dailyLock(n);
  const got = await deps.kv.set(lock, String(deps.now()), { nx: true, expiration: new Date(deps.now() + LOCK_SECONDS * 1000) });
  if (!got) return { day: n, created: false };
  try {
    if ((await getDay(deps.kv, n))?.postId) return { day: n, created: false };
    const plan = await planPalette(deps, epoch, n);
    // Nothing is written until the post exists: a throw here leaves no half-written day.
    const { postId } = await deps.reddit.submitDailyPost({
      title: dailyTitle(n, dayLabel(epoch, n)),
      textFallback: dailyFallback(plan.cues),
      day: n,
    });
    await commitPlan(deps, n, plan);
    const rec = { n, postId, cueIds: plan.cues.map((c) => c.id), createdAt: deps.now() };
    await putDay(deps.kv, n, rec);
    try {
      const { commentId } = await deps.reddit.stickyComment(postId, STICKY_TEXT);
      await putDay(deps.kv, n, { ...rec, commentId });
    } catch (e) {
      // The post is live and recorded; a missing sticky must not trigger a second post.
      console.error('sticky comment failed', e);
    }
    return { day: n, created: true };
  } finally {
    await deps.kv.del(lock);
  }
}

export async function onInstall(deps: Deps): Promise<void> {
  const { epoch } = await getMeta(deps.kv);
  if (epoch === undefined) await setEpoch(deps.kv, startOfUtcDay(deps.now()));
  await runDaily(deps);
}
