import { describe, expect, it } from 'vitest';
import { MemoryKv } from './memory';
import { centroid, crowd, getCue, getDay, getMeta, getProgress, markPlayed, putCue, putDay, putProgress, setEpoch, storeGuess, streak } from './repo';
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
});
