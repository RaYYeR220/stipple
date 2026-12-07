import { afterEach, describe, expect, it, vi } from 'vitest';
import { WIN_SCORE, createJourneys } from './journeys';
import type { JourneyClient } from './journeys';
import { MemoryKv } from './store/memory';

const VALID = { status: 'JOURNEY_RECEIPT_VALID', message: 'ok' };
const DENIED = { status: 'JOURNEY_RECEIPT_DENIED_NOT_ALLOWLISTED', message: 'Denied' };

function fakeClient(journeyId = 'j1', receipt = VALID) {
  const calls: { op: string; req?: unknown }[] = [];
  const client: JourneyClient = {
    startJourney: async () => {
      calls.push({ op: 'start' });
      return { journeyId, receipt };
    },
    journeyProgress: async (req) => {
      calls.push({ op: 'progress', req });
      return { receipt };
    },
    endJourney: async (req) => {
      calls.push({ op: 'end', req });
      return { receipt };
    },
  };
  return { client, calls };
}

afterEach(() => vi.restoreAllMocks());

describe('journeys', () => {
  it('starts on the first dot, progresses per slot, ends with the day total', async () => {
    const kv = new MemoryKv();
    const { client, calls } = fakeClient();
    const j = createJourneys(kv, client);
    for (let slot = 0; slot < 4; slot++) await j.dotPlaced({ day: 3, uid: 't2_a', slot, total: null });
    await j.dotPlaced({ day: 3, uid: 't2_a', slot: 4, total: 312 });
    expect(calls).toEqual([
      { op: 'start' },
      { op: 'progress', req: { journeyId: 'j1', progress: 0.2 } },
      { op: 'progress', req: { journeyId: 'j1', progress: 0.4 } },
      { op: 'progress', req: { journeyId: 'j1', progress: 0.6 } },
      { op: 'progress', req: { journeyId: 'j1', progress: 0.8 } },
      { op: 'progress', req: { journeyId: 'j1', progress: 1 } },
      { op: 'end', req: { journeyId: 'j1', complete: true, game: { win: true, score: 312 } } },
    ]);
    expect(kv.expires.has('jr:3:t2_a')).toBe(true);
  });

  it(`a day under ${WIN_SCORE} is not a win; each player and day has its own journey`, async () => {
    const kv = new MemoryKv();
    const { client, calls } = fakeClient();
    const j = createJourneys(kv, client);
    await j.dotPlaced({ day: 1, uid: 't2_a', slot: 4, total: WIN_SCORE - 1 });
    await j.dotPlaced({ day: 1, uid: 't2_b', slot: 0, total: null });
    await j.dotPlaced({ day: 2, uid: 't2_a', slot: 0, total: null });
    expect(calls.filter((c) => c.op === 'start')).toHaveLength(3);
    expect(calls.find((c) => c.op === 'end')?.req).toMatchObject({ game: { win: false, score: WIN_SCORE - 1 } });
  });

  it('concurrent first dots share one stored journey id', async () => {
    const kv = new MemoryKv();
    let n = 0;
    const { client, calls } = fakeClient();
    const j = createJourneys(kv, { ...client, startJourney: async () => ({ journeyId: `j${++n}`, receipt: VALID }) });
    await Promise.all([j.dotPlaced({ day: 1, uid: 't2_a', slot: 0, total: null }), j.dotPlaced({ day: 1, uid: 't2_a', slot: 0, total: null })]);
    await j.dotPlaced({ day: 1, uid: 't2_a', slot: 1, total: null });
    expect(n).toBe(2);
    const stored = await kv.get('jr:1:t2_a');
    const ids = calls.filter((c) => c.op === 'progress').map((c) => (c.req as { journeyId: string }).journeyId);
    expect(ids).toHaveLength(3);
    expect(new Set(ids)).toEqual(new Set([stored]));
  });

  it('not allowlisted: one start attempt per player-day, nothing else sent, nothing thrown', async () => {
    const kv = new MemoryKv();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { client, calls } = fakeClient('', DENIED);
    const j = createJourneys(kv, client);
    for (let slot = 0; slot < 4; slot++) await j.dotPlaced({ day: 1, uid: 't2_a', slot, total: null });
    await j.dotPlaced({ day: 1, uid: 't2_a', slot: 4, total: 400 });
    expect(calls).toEqual([{ op: 'start' }]);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('a throwing client is logged, never thrown', async () => {
    const kv = new MemoryKv();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const boom = () => Promise.reject(new Error('plugin down'));
    const j = createJourneys(kv, { startJourney: boom, journeyProgress: boom, endJourney: boom });
    await expect(j.dotPlaced({ day: 1, uid: 't2_a', slot: 0, total: null })).resolves.toBeUndefined();
    expect(err).toHaveBeenCalled();

    const { client } = fakeClient();
    const flaky = createJourneys(new MemoryKv(), { ...client, journeyProgress: boom });
    await expect(flaky.dotPlaced({ day: 1, uid: 't2_a', slot: 4, total: 300 })).resolves.toBeUndefined();
  });
});
