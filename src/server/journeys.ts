import type { DotEvent, Kv, TelemetryPort } from './ports';
import { keys } from './store/keys';

/** A day total at or above this counts as a win in Journeys. */
export const WIN_SCORE = 250;
const SLOTS = 5;
/** Stored when no journey could be started, so later slots don't retry it. */
const NONE = '-';
/** Cleanup only. */
const JOURNEY_TTL_S = 2 * 86_400;

type Receipt = { status: string; message: string };

/** The subset of `telemetry` from `@devvit/analytics/server/reddit` used here. */
export type JourneyClient = {
  startJourney(): Promise<{ journeyId: string; receipt: Receipt }>;
  journeyProgress(r: { journeyId: string; progress: number }): Promise<{ receipt: Receipt }>;
  endJourney(r: { journeyId: string; complete: boolean; game?: { win: boolean; score: number } }): Promise<{ receipt: Receipt }>;
};

async function attempt(what: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    console.error(`journey ${what} failed`, e);
  }
}

/**
 * One journey per player per palette: it starts with their first placed dot (normally slot 0),
 * moves (slot+1)/5 per dot, and ends complete with the day total. The journey id lives in the store,
 * so it needs nothing from the client. Events are denied until the app is allowlisted; that, and
 * every other failure, is logged and swallowed.
 */
export function createJourneys(kv: Kv, client: JourneyClient): TelemetryPort {
  async function journeyId(day: number, uid: string): Promise<string> {
    const key = keys.journey(day, uid);
    const stored = await kv.get(key);
    if (stored !== undefined) return stored;
    let id = NONE;
    try {
      const res = await client.startJourney();
      if (res.journeyId) id = res.journeyId;
      if (res.receipt.status !== 'JOURNEY_RECEIPT_VALID') console.log(`journey start: ${res.receipt.status} ${res.receipt.message}`);
    } catch (e) {
      console.error('journey start failed', e);
    }
    // A concurrent first dot may have stored its journey meanwhile: the stored one wins.
    if (!(await kv.set(key, id, { nx: true }))) return (await kv.get(key)) ?? id;
    await kv.expire(key, JOURNEY_TTL_S);
    return id;
  }

  return {
    async dotPlaced({ day, uid, slot, total }: DotEvent) {
      let id: string;
      try {
        id = await journeyId(day, uid);
      } catch (e) {
        console.error('journey lookup failed', e);
        return;
      }
      if (id === NONE) return;
      await attempt('progress', () => client.journeyProgress({ journeyId: id, progress: Math.min(1, (slot + 1) / SLOTS) }));
      if (total !== null) {
        await attempt('end', () => client.endJourney({ journeyId: id, complete: true, game: { win: total >= WIN_SCORE, score: total } }));
      }
    },
  };
}
