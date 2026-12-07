import { describe, expect, it } from 'vitest';
import { MemoryKv } from './memory';
import { percentile } from '../../shared/score';
import { keys } from './keys';
import {
  addDayPlayer,
  addToBoard,
  binIndex,
  boardPercentile,
  centroid,
  crowd,
  dayCounts,
  getCue,
  getDay,
  getGuess,
  getLateGuess,
  getMeta,
  getOwnGuess,
  getProgress,
  incrDayDots,
  markPlayed,
  putCue,
  putDay,
  putProgress,
  quantizePt,
  setEpoch,
  storeGuess,
  storeLateGuess,
  streak,
} from './repo';
import type { CueRec } from './repo';

const cue = (id = 'a'): CueRec => ({ id, text: 'rust', hex: '#aa5522', pt: { x: 0.1, y: 0.5 }, tier: 1, source: 'house', status: 'featured', plays: 0, sumMatch: 0, createdAt: 1 });

describe('MemoryKv', () => {
  it('zRange rank negative indices and reverse; score range', async () => {
    const kv = new MemoryKv();
    await kv.zAdd('z', { member: 'a', score: 1 }, { member: 'b', score: 2 }, { member: 'c', score: 3 });
    expect((await kv.zRange('z', 0, -1, { by: 'rank' })).map((m) => m.member)).toEqual(['a', 'b', 'c']);
    expect((await kv.zRange('z', 0, 1, { by: 'rank', reverse: true })).map((m) => m.member)).toEqual(['c', 'b']);
    expect((await kv.zRange('z', -2, -1, { by: 'rank' })).map((m) => m.member)).toEqual(['b', 'c']);
    expect((await kv.zRange('z', 2, 3, { by: 'score' })).map((m) => m.member)).toEqual(['b', 'c']);
    expect(await kv.hSetNX('h', 'f', '1')).toBe(1);
    expect(await kv.hSetNX('h', 'f', '2')).toBe(0);
    expect(await kv.incrBy('n', 5)).toBe(5);
  });
});

describe('repo', () => {
  it('roundtrips meta/day/cue/progress', async () => {
    const kv = new MemoryKv();
    expect(await getMeta(kv)).toEqual({});
    await setEpoch(kv, 1000);
    expect((await getMeta(kv)).epoch).toBe(1000);
    await putDay(kv, 2, { n: 2, cueIds: ['a'], createdAt: 5 });
    expect((await getDay(kv, 2))?.cueIds).toEqual(['a']);
    expect(await getDay(kv, 3)).toBeUndefined();
    await putCue(kv, cue());
    expect((await getCue(kv, 'a'))?.pt).toEqual({ x: 0.1, y: 0.5 });
    expect(await getProgress(kv, 1, 'u')).toBeUndefined();
    await putProgress(kv, 1, 'u', { slots: [1] });
    expect(await getProgress(kv, 1, 'u')).toEqual({ slots: [1] });
  });

  it('storeGuess is idempotent per uid', async () => {
    const kv = new MemoryKv();
    await putCue(kv, cue());
    expect(await storeGuess(kv, 'a', 'u1', { x: 0.2, y: 0.3 }, 80, 1)).toBe(true);
    expect(await storeGuess(kv, 'a', 'u1', { x: 0.9, y: 0.9 }, 10, 2)).toBe(false);
    const c = await getCue(kv, 'a');
    expect(c?.plays).toBe(1);
    expect(c?.sumMatch).toBe(80);
  });

  it('bins sum equals plays and crowd returns points', async () => {
    const kv = new MemoryKv();
    await putCue(kv, cue());
    for (let i = 0; i < 7; i++) await storeGuess(kv, 'a', `u${i}`, { x: (i * 0.13) % 1, y: 0.1 * i }, 50 + i, i);
    const r = await crowd(kv, 'a');
    expect(r.bins.reduce((s, v) => s + v, 0)).toBe(7);
    expect(r.bins.length).toBe(64 * 32);
    expect(r.pts.length).toBe(7);
    expect(r.matches.length).toBe(7);
  });

  it('crowd caps with deterministic sample', async () => {
    const kv = new MemoryKv();
    await putCue(kv, cue());
    for (let i = 0; i < 30; i++) await storeGuess(kv, 'a', `u${String(i).padStart(2, '0')}`, { x: i / 30, y: 0.5 }, 50, i);
    const r1 = await crowd(kv, 'a', 10);
    const r2 = await crowd(kv, 'a', 10);
    expect(r1.pts.length).toBeLessThanOrEqual(10);
    expect(r1.pts).toEqual(r2.pts);
    expect(r1.bins.reduce((s, v) => s + v, 0)).toBe(30);
  });

  it('centroid wraps around hue', async () => {
    const kv = new MemoryKv();
    await putCue(kv, cue());
    expect(centroid((await getCue(kv, 'a'))!)).toBeNull();
    await storeGuess(kv, 'a', 'u1', { x: 0.98, y: 0.4 }, 50, 1);
    await storeGuess(kv, 'a', 'u2', { x: 0.02, y: 0.6 }, 50, 2);
    const at = centroid((await getCue(kv, 'a'))!)!;
    const d = Math.min(at.x, 1 - at.x);
    expect(d).toBeLessThan(0.03);
    expect(at.y).toBeCloseTo(0.5, 3);
  });

  it('streak', async () => {
    const kv = new MemoryKv();
    for (const d of [3, 4, 5]) await markPlayed(kv, 'u', d);
    expect(await streak(kv, 'u', 5)).toBe(3);
    expect(await streak(kv, 'u', 6)).toBe(3);
    expect(await streak(kv, 'u', 7)).toBe(0);
    expect(await streak(kv, 'nobody', 5)).toBe(0);
  });

  it('quantizePt keeps 4 decimals and wraps x into [0,1)', () => {
    expect(quantizePt({ x: 0.123456, y: 0.987654 })).toEqual({ x: 0.1235, y: 0.9877 });
    expect(quantizePt({ x: 0.99996, y: 0.5 }).x).toBe(0);
    expect(quantizePt({ x: -0.25, y: 0 }).x).toBe(0.75);
  });

  it('getGuess reads back the stored guess; storeGuess stores the quantized point', async () => {
    const kv = new MemoryKv();
    await putCue(kv, cue());
    expect(await getGuess(kv, 'a', 'u1')).toBeUndefined();
    await storeGuess(kv, 'a', 'u1', { x: 0.123456, y: 0.5 }, 77, 1234);
    expect(await getGuess(kv, 'a', 'u1')).toEqual({ pt: { x: 0.1235, y: 0.5 }, match: 77, ts: 1234 });
    const c = await crowd(kv, 'a');
    expect(c.pts).toEqual([{ x: 0.1235, y: 0.5 }]);
  });

  it('crowd can exclude one uid from points, counts, sums and bins', async () => {
    const kv = new MemoryKv();
    await putCue(kv, cue());
    await storeGuess(kv, 'a', 'me', { x: 0.5, y: 0.5 }, 90, 5);
    await storeGuess(kv, 'a', 'u1', { x: 0.2, y: 0.3 }, 40, 3);
    await storeGuess(kv, 'a', 'u2', { x: 0.7, y: 0.6 }, 60, 1);
    const all = await crowd(kv, 'a');
    expect(all.n).toBe(3);
    expect(all.sumMatch).toBe(190);
    const r = await crowd(kv, 'a', 2000, 'me');
    expect(r.n).toBe(2);
    expect(r.sumMatch).toBe(100);
    // Oldest first (u2 at ts 1, then u1 at ts 3), never the excluded dot.
    expect(r.pts).toEqual([
      { x: 0.7, y: 0.6 },
      { x: 0.2, y: 0.3 },
    ]);
    expect(r.matches).toEqual([60, 40]);
    expect(r.bins.reduce((s, v) => s + v, 0)).toBe(2);
    expect(r.bins[binIndex({ x: 0.5, y: 0.5 })]).toBe(0);
  });

  it('day counters: players are distinct, dots count every new guess', async () => {
    const kv = new MemoryKv();
    expect(await dayCounts(kv, 4)).toEqual({ players: 0, dots: 0 });
    expect(await addDayPlayer(kv, 4, 'u1')).toBe(true);
    expect(await addDayPlayer(kv, 4, 'u1')).toBe(false);
    await addDayPlayer(kv, 4, 'u2');
    await incrDayDots(kv, 4);
    await incrDayDots(kv, 4);
    await incrDayDots(kv, 4);
    expect(await dayCounts(kv, 4)).toEqual({ players: 2, dots: 3 });
    expect(await dayCounts(kv, 5)).toEqual({ players: 0, dots: 0 });
    expect(await kv.hLen(keys.dayPlayers(4))).toBe(2);
  });

  it('boardPercentile is rank-based and agrees with percentile() on the other finishers', async () => {
    const kv = new MemoryKv();
    await addToBoard(kv, 1, 'me', 300);
    expect(await boardPercentile(kv, 1, 'me', 300)).toBeNull();
    await addToBoard(kv, 1, 'a', 100);
    await addToBoard(kv, 1, 'b', 300);
    expect(await boardPercentile(kv, 1, 'me', 300)).toBeNull(); // only 2 others
    await addToBoard(kv, 1, 'c', 450);
    expect(await boardPercentile(kv, 1, 'me', 300)).toBe(percentile(300, [100, 300, 450]));
    // A seeded pseudo-random board, checked against the reference implementation.
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const scores: number[] = [];
    for (let i = 0; i < 97; i++) {
      const s = Math.floor(rnd() * 501);
      scores.push(s);
      await addToBoard(kv, 2, `u${i}`, s);
    }
    for (const mine of [0, 1, 137, 250, 499, 500]) {
      expect(await boardPercentile(kv, 2, 'outsider', mine)).toBe(percentile(mine, scores));
    }
    // A finisher is never compared against themselves.
    expect(await boardPercentile(kv, 2, 'u5', scores[5]!)).toBe(percentile(scores[5]!, scores.filter((_, i) => i !== 5)));
  });

  it('late guesses are once-only and never touch crowd stats', async () => {
    const kv = new MemoryKv();
    await putCue(kv, cue());
    expect(await storeLateGuess(kv, 'a', 'u1', { x: 0.2, y: 0.3 }, 80, 9)).toBe(true);
    expect(await storeLateGuess(kv, 'a', 'u1', { x: 0.9, y: 0.9 }, 10, 10)).toBe(false);
    expect(await kv.hGet(keys.lateGuesses('a'), 'u1')).toBe('0.2000,0.3000,80,9');
    expect(await getLateGuess(kv, 'a', 'u1')).toEqual({ pt: { x: 0.2, y: 0.3 }, match: 80, ts: 9 });
    expect(await getGuess(kv, 'a', 'u1')).toBeUndefined();
    const c = (await getCue(kv, 'a'))!;
    expect([c.plays, c.sumMatch, c.sx, c.sy, c.sumY]).toEqual([0, 0, 0, 0, 0]);
    const r = await crowd(kv, 'a');
    expect(r.n).toBe(0);
    expect(r.bins.reduce((s, v) => s + v, 0)).toBe(0);
  });

  it('getOwnGuess prefers the real dot, then the late one', async () => {
    const kv = new MemoryKv();
    await putCue(kv, cue());
    expect(await getOwnGuess(kv, 'a', 'u1')).toBeUndefined();
    await storeLateGuess(kv, 'a', 'u1', { x: 0.2, y: 0.3 }, 80, 9);
    expect(await getOwnGuess(kv, 'a', 'u1')).toEqual({ pt: { x: 0.2, y: 0.3 }, match: 80, ts: 9, late: true });
    await storeGuess(kv, 'a', 'u1', { x: 0.5, y: 0.5 }, 60, 3);
    expect(await getOwnGuess(kv, 'a', 'u1')).toEqual({ pt: { x: 0.5, y: 0.5 }, match: 60, ts: 3, late: false });
  });
});
