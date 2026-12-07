import { wrapX } from '../../shared/field';
import { deltaE } from '../../shared/score';
import type { Tier } from '../../shared/types';
import type { Deps } from '../ports';
import { keys } from '../store/keys';
import { getCue } from '../store/repo';
import type { CueRec } from '../store/repo';

export const MIN_HUE_GAP = 0.08;
export const MIN_DELTA_E = 0.08;
export const ATLAS_WINDOW_DAYS = 30;

export const tierFromMean = (mean: number): Tier => (mean >= 80 ? 1 : mean >= 60 ? 2 : 3);
export const meanMatch = (c: Pick<CueRec, 'plays' | 'sumMatch'>): number => (c.plays > 0 ? c.sumMatch / c.plays : 0);

export function hueGap(a: number, b: number): number {
  const d = Math.abs(wrapX(a) - wrapX(b));
  return Math.min(d, 1 - d);
}

/** Lower-cased texts that entered the atlas in the last 30 days (days n-30 .. n). */
export async function recentAtlasTexts(deps: Deps, n: number): Promise<Set<string>> {
  const rows = await deps.kv.zRange(keys.atlas, 0, -1, { by: 'rank' });
  const out = new Set<string>();
  for (const r of rows) {
    if (r.score < n - ATLAS_WINDOW_DAYS) continue;
    const c = await getCue(deps.kv, r.member);
    if (c) out.add(c.text.toLowerCase());
  }
  return out;
}

/**
 * Community cues worth featuring on day n, best mean first, at most `max`.
 * Pure read: nothing is promoted here. `tiers` limits the search to tiers the day has slots for.
 */
export async function pickCommunity(deps: Deps, n: number, max = 3, tiers?: readonly Tier[]): Promise<CueRec[]> {
  const { minPlays, requireApproval } = await deps.reddit.settings();
  const ids = await deps.kv.zRange(keys.poolPending, 0, -1, { by: 'rank' });
  const recent = await recentAtlasTexts(deps, n);
  const cands: { c: CueRec; mean: number; tier: Tier; forced: boolean }[] = [];
  for (const { member } of ids) {
    const c = await getCue(deps.kv, member);
    if (!c || c.status !== 'pending' || c.source !== 'community') continue;
    if (c.plays < minPlays && !c.forced) continue;
    if (requireApproval && c.approved !== true && !c.forced) continue;
    if (recent.has(c.text.toLowerCase())) continue;
    const mean = meanMatch(c);
    // A forced cue with no real mean yet takes the first tier the day has slots for.
    const tier = c.forced && c.plays < minPlays ? (tiers?.[0] ?? 2) : tierFromMean(mean);
    if (tiers && !tiers.includes(tier) && !c.forced) continue;
    cands.push({ c, mean, tier, forced: c.forced === true });
  }
  cands.sort((a, b) => Number(b.forced) - Number(a.forced) || b.mean - a.mean || a.c.createdAt - b.c.createdAt || (a.c.id < b.c.id ? -1 : 1));
  const picked: CueRec[] = [];
  const texts = new Set<string>();
  for (const { c, tier } of cands) {
    if (picked.length >= max) break;
    if (texts.has(c.text.toLowerCase())) continue;
    if (picked.some((p) => hueGap(p.pt.x, c.pt.x) < MIN_HUE_GAP || deltaE(p.pt, c.pt) < MIN_DELTA_E)) continue;
    texts.add(c.text.toLowerCase());
    picked.push({ ...c, tier });
  }
  return picked;
}
