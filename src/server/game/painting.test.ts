import { describe, expect, it } from 'vitest';
import type { Pt } from '../../shared/field';
import type { PaintingResponse } from '../../shared/types';
import { bank } from '../content/bank';
import { createApp } from '../app';
import type { Deps } from '../ports';
import { keys } from '../store/keys';
import { FakeRealtime, FakeReddit, MemoryKv, fakeCtx } from '../store/memory';
import { putCue, putDay, setEpoch, storeGuess, storeLateGuess } from '../store/repo';
import type { CueRec } from '../store/repo';
import { runDaily } from '../jobs/daily';
import { foldDay, getPainting } from './painting';
import { submitGuess } from './guess';

const HOUR = 3_600_000;
const DAY = 86_400_000;
const EPOCH = Date.UTC(2026, 11, 7);
const ALICE = 't2_alice';

function world(today = 2) {
  const kv = new MemoryKv();
  const clock = { now: EPOCH + (today - 1) * DAY + HOUR };
  const d: Deps = { kv, reddit: new FakeReddit(), realtime: new FakeRealtime(), ctx: () => fakeCtx({ userId: ALICE, username: 'alice' }), now: () => clock.now };
  const anon: Deps = { ...d, ctx: () => fakeCtx({}) };
  return { kv, d, anon };
}

async function seedDay(kv: MemoryKv, n: number, prefix: string, cueCount = 5): Promise<string[]> {
  await setEpoch(kv, EPOCH);
  const ids: string[] = [];
  for (let i = 0; i < cueCount; i++) {
    const b = bank[(n * 7 + i) % bank.length]!;
    const c: CueRec = { id: `${prefix}${i}`, text: b.text, hex: b.hex, pt: b.pt, tier: b.tier, source: 'house', status: 'featured', plays: 0, sumMatch: 0, day: n, createdAt: 0 };
    await putCue(kv, c);
    ids.push(c.id);
  }
  await putDay(kv, n, { n, cueIds: ids, createdAt: EPOCH + (n - 1) * DAY });
  return ids;
}
const dots = async (kv: MemoryKv, id: string, count: number, tag = 'u') => {
  for (let i = 0; i < count; i++) await storeGuess(kv, id, `${tag}${i}`, { x: (i * 0.0237 + 0.01) % 1, y: ((i * 0.031) % 0.95) + 0.02 }, 50, i);
};

describe('community painting', () => {
  it('folds two cues of 40 dots: dots 80, days 1, coverage > 0', async () => {
    const w = world();
    const ids = await seedDay(w.kv, 1, 'a', 2);
    for (const id of ids) await dots(w.kv, id, 40);
    expect(await foldDay(w.d, 1)).toEqual({ folded: true });
    const p = await getPainting(w.anon);
    expect(p.dots).toBe(80);
    expect(p.days).toBe(1);
    expect(p.coverage).toBeGreaterThan(0);
    expect(p.points).toHaveLength(80);
    expect(p.mine).toBeNull();
  });

  it('folding twice changes nothing', async () => {
    const w = world();
    const ids = await seedDay(w.kv, 1, 'a', 2);
    for (const id of ids) await dots(w.kv, id, 10);
    await foldDay(w.d, 1);
    const before = await getPainting(w.anon);
    expect(await foldDay(w.d, 1)).toEqual({ folded: false });
    expect(await getPainting(w.anon)).toEqual(before);
  });

  it('a late (cgl) dot never enters the painting', async () => {
    const w = world();
    const [id] = await seedDay(w.kv, 1, 'a', 1);
    await dots(w.kv, id!, 3);
    await storeLateGuess(w.kv, id!, 'late', { x: 0.9, y: 0.9 }, 10, 5);
    await foldDay(w.d, 1);
    const p = await getPainting(w.anon);
    expect(p.dots).toBe(3);
    expect(p.points.some((q) => q.x === 0.9)).toBe(false);
    expect(await w.kv.hGet(keys.paintPts(1), id!)).not.toContain('0.900,0.900');
  });

  it('day 2 sees day-1 points but never its own (today) points', async () => {
    const w = world(2);
    const [a] = await seedDay(w.kv, 1, 'a', 1);
    await dots(w.kv, a!, 5);
    await foldDay(w.d, 1);
    // A day-2 record folded early (e.g. by a bad retry) is still hidden while it is today.
    const [b] = await seedDay(w.kv, 2, 'b', 1);
    await storeGuess(w.kv, b!, 'x', { x: 0.777, y: 0.333 }, 50, 1);
    await foldDay(w.d, 2);
    const p = await getPainting(w.anon);
    expect(p.points).toHaveLength(5);
    expect(p.points.some((q) => q.x === 0.777)).toBe(false);
  });

  it('mine is null before the user finishes the day, then their five dots', async () => {
    const w = world(2);
    await seedDay(w.kv, 2, 'b', 5);
    const mineWant: Pt[] = [];
    for (let slot = 0; slot < 5; slot++) {
      expect((await getPainting(w.d, 2)).mine).toBeNull();
      const pt = { x: 0.1 + slot * 0.15, y: 0.2 + slot * 0.1 };
      mineWant.push(pt);
      await submitGuess(w.d, { day: 2, slot, x: pt.x, y: pt.y });
    }
    const got = (await getPainting(w.d)).mine!;
    expect(got).toHaveLength(5);
    got.forEach((g, i) => {
      expect(g.x).toBeCloseTo(mineWant[i]!.x, 3);
      expect(g.y).toBeCloseTo(mineWant[i]!.y, 3);
    });
  });

  it('caps the response at 3000 points (30 cues x 150)', async () => {
    const w = world(3);
    for (let n = 1; n <= 2; n++) {
      const ids = await seedDay(w.kv, n, `d${n}-`, 15);
      for (const id of ids) await dots(w.kv, id, 150);
      await foldDay(w.d, n);
    }
    const p = await getPainting(w.anon);
    expect(p.points).toHaveLength(3000);
    expect(p.dots).toBe(4500);
  });

  it('GET /api/painting returns the shape, 200 logged out', async () => {
    const w = world();
    const [id] = await seedDay(w.kv, 1, 'a', 1);
    await dots(w.kv, id!, 4);
    await foldDay(w.d, 1);
    const app = createApp(w.anon);
    const res = await app.request('/api/painting');
    expect(res.status).toBe(200);
    const body = (await res.json()) as PaintingResponse;
    expect(Object.keys(body).sort()).toEqual(['coverage', 'days', 'dots', 'mine', 'points']);
    expect(body.mine).toBeNull();
    expect(body.points).toHaveLength(4);
    expect((await app.request('/api/painting?day=abc')).status).toBe(400);
  });

  it('runDaily folds yesterday before posting, and a fold failure does not block posting', async () => {
    const w = world(2);
    const [id] = await seedDay(w.kv, 1, 'a', 5);
    await dots(w.kv, id!, 6);
    expect((await runDaily(w.d)).created).toBe(true);
    expect((await getPainting(w.anon)).dots).toBe(6);

    const w2 = world(2);
    await seedDay(w2.kv, 1, 'a', 5);
    const orig = w2.kv.hSet.bind(w2.kv);
    w2.kv.hSet = async (k, f) => {
      if (k === keys.paintPts(1)) throw new Error('boom');
      return orig(k, f);
    };
    expect((await runDaily(w2.d)).created).toBe(true);
    expect(await w2.kv.hGet(keys.paintDays, '1')).toBeUndefined();
    expect(await w2.kv.get(keys.dailyLock(2))).toBeUndefined();
  });

  it('coverage maths: 100 distinct 96x48 cells (with repeats) = 0.022', async () => {
    const w = world();
    const [id] = await seedDay(w.kv, 1, 'a', 1);
    let k = 0;
    for (let c = 0; c < 10; c++)
      for (let r = 0; r < 10; r++) {
        const p = { x: (c + 0.5) / 96, y: (r + 0.5) / 48 };
        await storeGuess(w.kv, id!, `a${k}`, p, 50, k);
        await storeGuess(w.kv, id!, `b${k++}`, p, 50, k);
      }
    await foldDay(w.d, 1);
    const p = await getPainting(w.anon);
    expect(p.dots).toBe(200);
    expect(p.coverage).toBe(0.022);
  });

  it('a failure mid-fold then a retry gives exact counts', async () => {
    const w = world();
    const ids = await seedDay(w.kv, 1, 'a', 2);
    for (const id of ids) await dots(w.kv, id, 10);
    const orig = w.kv.hSet.bind(w.kv);
    let fail = true;
    w.kv.hSet = async (k, f) => {
      if (fail && k === keys.paintCov) throw new Error('boom');
      return orig(k, f);
    };
    await expect(foldDay(w.d, 1)).rejects.toThrow('boom');
    expect((await getPainting(w.anon)).days).toBe(0);
    fail = false;
    await foldDay(w.d, 1);
    const once = await getPainting(w.anon);
    expect(once.dots).toBe(20);
    expect(once.days).toBe(1);
    await foldDay(w.d, 1);
    expect(await getPainting(w.anon)).toEqual(once);
  });

  it('runDaily folds every missed day, and the budget spreads across all days', async () => {
    const w = world(4);
    for (let n = 1; n <= 3; n++) {
      const ids = await seedDay(w.kv, n, `m${n}-`, 5);
      await dots(w.kv, ids[0]!, 5, `u${n}`);
    }
    await runDaily(w.d);
    const p = await getPainting(w.anon);
    expect(p.days).toBe(3);
    expect(p.dots).toBe(15);

    const w2 = world(31);
    for (let n = 1; n <= 30; n++) {
      const ids = await seedDay(w2.kv, n, `s${n}-`, 5);
      for (const id of ids) await dots(w2.kv, id, 150);
      await foldDay(w2.d, n);
    }
    const q = await getPainting(w2.anon);
    expect(q.points).toHaveLength(3000);
    // 100 per day from each of the 30 days, not the newest four.
    expect(q.dots).toBe(30 * 750);
  });
});
