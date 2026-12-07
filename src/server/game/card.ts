import { dayLabel } from '../../shared/day';
import { fieldHex } from '../../shared/field';
import type { CardResponse, SlotResult } from '../../shared/types';
import type { Deps } from '../ports';
import { dayCounts, getCue, getDay, streak } from '../store/repo';
import type { CueRec } from '../store/repo';
import { SLOTS, dayLink, loadDay, loadProgress } from './today';
import type { DayCtx } from './today';

/** The player's five dot colours once the day is done (an author's own cue shows its target). */
async function finishedStrip(deps: Deps, dc: DayCtx, uid: string): Promise<CardResponse['mine']> {
  const p = await loadProgress(deps, dc.n, uid);
  const slots = p.slots.filter((s): s is SlotResult => s !== null);
  if (!p.done || p.total === null || slots.length !== SLOTS) return null;
  return { strip: slots.map((s) => fieldHex(s.guess ?? s.target)), total: p.total };
}

/** Day n−1's cues with their target colours, if that day exists. */
async function yesterday(deps: Deps, n: number): Promise<CardResponse['yesterday']> {
  if (n <= 1) return null;
  const prev = await getDay(deps.kv, n - 1);
  if (!prev) return null;
  const cues = await Promise.all(prev.cueIds.map((id) => getCue(deps.kv, id)));
  return { cues: cues.filter((c): c is CueRec => c !== undefined).map((c) => ({ text: c.text, hex: fieldHex(c.pt) })) };
}

/**
 * GET /api/card: the inline feed card. Never carries a target or a crowd position of day n;
 * the strip of the player's own dots appears only once their day is done.
 */
export async function getCard(deps: Deps, n?: number): Promise<CardResponse> {
  const dc = await loadDay(deps, n);
  const uid = deps.ctx().userId;
  const [counts, prev, mine, st, link] = await Promise.all([
    dayCounts(deps.kv, dc.n),
    yesterday(deps, dc.n),
    uid === undefined ? null : finishedStrip(deps, dc, uid),
    uid === undefined ? 0 : streak(deps.kv, uid, dc.today),
    dayLink(deps, dc),
  ]);
  return { day: dc.n, label: dayLabel(dc.epoch, dc.n), players: counts.players, dots: counts.dots, mine, yesterday: prev, streak: st, ...link };
}
