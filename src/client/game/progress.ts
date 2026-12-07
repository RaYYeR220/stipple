import type { SlotResult } from '../../shared/types';

export const SLOTS = 5;

/**
 * Which slot to show. A slot needs showing when it is still to play, or when it was resolved
 * without a dot placed today (read in Fresh cues, or the player's own cue) and the player has not
 * seen that reveal yet. `SLOTS` means nothing is left: go to the result.
 */
export function nextOpen(results: (SlotResult | null)[], seen: ReadonlySet<number>, from = 0): number {
  for (let k = Math.max(0, from); k < SLOTS; k++) {
    const r = results[k] ?? null;
    if (r === null) return k;
    if (r.via !== 'play' && !seen.has(k)) return k;
  }
  return SLOTS;
}

/** `seen:<day>` is stored as "0,3". */
export function parseSeen(raw: string | null): Set<number> {
  const out = new Set<number>();
  for (const part of (raw ?? '').split(',')) {
    const n = Number(part);
    if (part !== '' && Number.isInteger(n) && n >= 0 && n < SLOTS) out.add(n);
  }
  return out;
}

export const formatSeen = (seen: ReadonlySet<number>): string => [...seen].sort((a, b) => a - b).join(',');
