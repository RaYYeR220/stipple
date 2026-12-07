import { dayIndex, dayLabel, startOfUtcDay, weekdayTiers } from '../../shared/day';
import { deltaE } from '../../shared/score';
import type { Tier } from '../../shared/types';
import { bank } from '../content/bank';
import type { BankCue } from '../content/bank';
import type { Deps } from '../ports';
import { keys } from '../store/keys';
import { getCue, getDay, getMeta, putCue, putDay, setEpoch } from '../store/repo';
import type { CueRec } from '../store/repo';
import { foldDay } from '../game/painting';
import { STICKY_TEXT, dailyFallback, dailyTitle } from './copy';
import { MIN_DELTA_E, pickCommunity, recentAtlasTexts } from './promote';

const LOCK_SECONDS = 300;
const FOLD_WINDOW = 30;

type Plan = {
  cues: CueRec[];
  promoted: string[];
  /** Community cues as they were in the pool, to roll back a failed commit. */
  originals: CueRec[];
  bankUsed: { member: string; score: number }[];
};

const houseRec = (b: BankCue, id: string, tier: Tier, n: number, now: number): CueRec => ({
  id,
  text: b.text,
  hex: b.hex,
  pt: b.pt,
  tier,
  source: 'house',
  status: 'featured',
  plays: 0,
  sumMatch: 0,
  day: n,
  createdAt: now,
});

/** Decides the day's palette without writing anything. `src` is the cue bank (a seam for tests). */
/** Mod-added house cues, oldest first. */
async function customBank(deps: Deps): Promise<BankCue[]> {
  const rows = await deps.kv.zRange(keys.bankCustomIdx, 0, -1, { by: 'rank' });
  const out: BankCue[] = [];
  for (const { member } of rows) {
    const h = await deps.kv.hGetAll(keys.bankCustom(member));
    if (h.text === undefined) continue;
    out.push({ id: member, text: h.text, hex: h.hex ?? '', pt: { x: Number(h.px), y: Number(h.py) }, tier: Number(h.tier) as Tier });
  }
  return out;
}

async function planPalette(deps: Deps, epoch: number, n: number, bankSrc: readonly BankCue[] = bank): Promise<Plan> {
  // Custom cues come first, so each tier prefers them while unused.
  const src = [...(await customBank(deps)), ...bankSrc];
  const slots = weekdayTiers(epoch, n);
  const now = deps.now();
  const tierSet = [...new Set(slots)] as Tier[];
  const community = await pickCommunity(deps, n, 3, tierSet);
  const originals: CueRec[] = [];
  const chosen: (CueRec | undefined)[] = slots.map(() => undefined);
  const promoted: string[] = [];

  for (const [i, t] of slots.entries()) {
    const k = community.findIndex((c) => c.tier === t);
    if (k < 0) continue;
    const [c] = community.splice(k, 1);
    if (!c) continue;
    chosen[i] = { ...c, status: 'featured', day: n };
    promoted.push(c.id);
    originals.push(c);
  }

  // A forced (mod-featured) cue is taken in any open slot, whatever its tier.
  for (const c of community.filter((x) => x.forced)) {
    const i = chosen.findIndex((x) => x === undefined);
    if (i < 0) break;
    community.splice(community.indexOf(c), 1);
    chosen[i] = { ...c, tier: slots[i]!, status: 'featured', day: n };
    promoted.push(c.id);
    originals.push(c);
  }

  const recent = await recentAtlasTexts(deps, n);
  const taken = () => chosen.filter((c): c is CueRec => c !== undefined);
  const texts = new Set(taken().map((c) => c.text.toLowerCase()));
  const minDe = (b: BankCue) => Math.min(Infinity, ...taken().map((c) => deltaE(c.pt, b.pt)));
  const near = (b: BankCue) => minDe(b) < MIN_DELTA_E;
  const dupe = (b: BankCue) => texts.has(b.text.toLowerCase());
  const fresh = (b: BankCue) => !near(b) && !dupe(b) && !recent.has(b.text.toLowerCase());

  const usedRows = await deps.kv.zRange(keys.bankUsed, 0, -1, { by: 'rank' });
  const used = new Set(usedRows.map((r) => r.member));
  const byId = new Map(src.map((b) => [b.id, b]));
  const bankUsed: Plan['bankUsed'] = [];

  for (const [i, t] of slots.entries()) {
    if (chosen[i]) continue;
    // Unused cues in bank order, then used ones least recently used first (usedRows is ordered by day used).
    const lru = usedRows.map((r) => byId.get(r.member)).filter((b): b is BankCue => b !== undefined);
    const ordered = (tier: Tier) => [...src.filter((b) => b.tier === tier && !used.has(b.id)), ...lru.filter((b) => b.tier === tier)];
    const sameTier = ordered(t);
    const otherTiers = ([1, 2, 3] as Tier[])
      .filter((x) => x !== t)
      .sort((a, b) => Math.abs(a - t) - Math.abs(b - t))
      .flatMap(ordered);
    const all = [...sameTier, ...otherTiers];
    // Preference ladder: the same-day rules (delta E >= 0.08, no repeated text) are only ever relaxed
    // in the last step, and a repeated text is never accepted.
    const pick =
      sameTier.find(fresh) ??
      sameTier.find((b) => !near(b) && !dupe(b)) ??
      all.find((b) => !near(b) && !dupe(b)) ??
      all.filter((b) => !dupe(b)).sort((a, b) => minDe(b) - minDe(a))[0];
    if (!pick) throw new Error(`no bank cue available for tier ${t}`);
    const reuse = used.has(pick.id);
    chosen[i] = houseRec(pick, reuse ? `${pick.id}~${n}` : pick.id, t, n, now);
    texts.add(pick.text.toLowerCase());
    used.add(pick.id);
    bankUsed.push({ member: pick.id, score: n });
  }

  return { cues: taken().sort((a, b) => a.tier - b.tier), promoted, originals, bankUsed };
}

/**
 * Persists a plan's cues and bookkeeping and returns an undo. Failure inside also undoes, so a retry re-plans
 * from a clean state. Undo restores bank:used scores a reused cue had before (it must not look unused).
 */
async function commitPlan(deps: Deps, n: number, plan: Plan): Promise<() => Promise<void>> {
  const prior = new Map<string, number | undefined>();
  for (const b of plan.bankUsed) prior.set(b.member, await deps.kv.zScore(keys.bankUsed, b.member));
  const undo = async () => {
    const orig = new Map(plan.originals.map((c) => [c.id, c]));
    for (const c of plan.cues) {
      const o = orig.get(c.id);
      if (o) {
        await putCue(deps.kv, o);
        await deps.kv.hDel(keys.cue(c.id), ['day']);
        await deps.kv.zAdd(keys.poolPending, { member: c.id, score: o.createdAt });
      } else await deps.kv.del(keys.cue(c.id));
    }
    await deps.kv.zRem(keys.atlas, plan.cues.map((c) => c.id));
    for (const [member, score] of prior) {
      if (score === undefined) await deps.kv.zRem(keys.bankUsed, [member]);
      else await deps.kv.zAdd(keys.bankUsed, { member, score });
    }
  };
  try {
    for (const c of plan.cues) {
      await putCue(deps.kv, c);
      await deps.kv.zAdd(keys.atlas, { member: c.id, score: n });
    }
    if (plan.promoted.length) await deps.kv.zRem(keys.poolPending, plan.promoted);
    if (plan.bankUsed.length) await deps.kv.zAdd(keys.bankUsed, ...plan.bankUsed);
  } catch (e) {
    await undo();
    throw e;
  }
  return undo;
}

async function epochOf(deps: Deps): Promise<number> {
  const { epoch } = await getMeta(deps.kv);
  if (epoch !== undefined) return epoch;
  const e = startOfUtcDay(deps.now());
  await setEpoch(deps.kv, e);
  return e;
}

/** Assembles and saves day n's palette; returns the cue ids in slot order. */
export async function assemblePalette(deps: Deps, n: number, src: readonly BankCue[] = bank): Promise<string[]> {
  const plan = await planPalette(deps, await epochOf(deps), n, src);
  await commitPlan(deps, n, plan);
  return plan.cues.map((c) => c.id);
}

/**
 * Two-phase: the palette and the day record are persisted before the post exists, then the post id
 * is recorded straight after it. A retry resumes from whichever step is missing and never posts twice.
 * It runs at 00:00 UTC and again at minute 7 of every hour, so a failed run is retried the same day;
 * once the day has its post and sticky, a run only reads the day record.
 */
export async function runDaily(deps: Deps, src: readonly BankCue[] = bank): Promise<{ day: number; created: boolean }> {
  const epoch = await epochOf(deps);
  const n = dayIndex(epoch, deps.now());
  const first = await getDay(deps.kv, n);
  if (first?.postId && first.commentId) return { day: n, created: false };

  const lock = keys.dailyLock(n);
  const token = `${deps.now()}:${Math.random().toString(36).slice(2)}`;
  const got = await deps.kv.set(lock, token, { nx: true, expiration: new Date(deps.now() + LOCK_SECONDS * 1000) });
  if (!got) return { day: n, created: false };
  try {
    // Finished days join the community painting before today's palette exists: every unfolded day
    // with a record (last 30), so a missed run heals. Idempotent; a failure never blocks posting.
    for (let d = Math.max(1, n - FOLD_WINDOW); d < n; d++) {
      try {
        await foldDay(deps, d);
      } catch (e) {
        console.error(`painting fold of day ${d} failed`, e);
      }
    }
    let rec = await getDay(deps.kv, n);
    let created = false;
    if (!rec) {
      const plan = await planPalette(deps, epoch, n, src);
      const undo = await commitPlan(deps, n, plan);
      rec = { n, cueIds: plan.cues.map((c) => c.id), createdAt: deps.now() };
      try {
        await putDay(deps.kv, n, rec);
      } catch (e) {
        await undo();
        throw e;
      }
    }
    if (!rec.postId) {
      const cues = (await Promise.all(rec.cueIds.map((id) => getCue(deps.kv, id)))).filter((c): c is CueRec => c !== undefined);
      const { postId } = await deps.reddit.submitDailyPost({
        title: dailyTitle(n, dayLabel(epoch, n)),
        textFallback: dailyFallback(cues),
        day: n,
      });
      rec = { ...rec, postId };
      await putDay(deps.kv, n, rec);
      created = true;
    }
    if (!rec.commentId && rec.postId) {
      try {
        const { commentId } = await deps.reddit.stickyComment(rec.postId, STICKY_TEXT);
        await putDay(deps.kv, n, { ...rec, commentId });
      } catch (e) {
        // The post is live and recorded; the next run retries only the comment.
        console.error('sticky comment failed', e);
      }
    }
    return { day: n, created };
  } finally {
    if ((await deps.kv.get(lock)) === token) await deps.kv.del(lock);
  }
}

export async function onInstall(deps: Deps): Promise<void> {
  const { epoch } = await getMeta(deps.kv);
  if (epoch === undefined) await setEpoch(deps.kv, startOfUtcDay(deps.now()));
  await runDaily(deps);
}
