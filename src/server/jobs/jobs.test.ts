import { describe, expect, it } from 'vitest';
import { deltaE } from '../../shared/score';
import type { Pt } from '../../shared/field';
import { fieldHex } from '../../shared/field';
import { bank } from '../content/bank';
import type { Deps } from '../ports';
import type { RedditSettings } from '../ports';
import { keys } from '../store/keys';
import { FakeRealtime, FakeReddit, MemoryKv, fakeCtx } from '../store/memory';
import { getCue, getDay, getMeta, putCue } from '../store/repo';
import type { CueRec } from '../store/repo';
import { STICKY_TEXT } from './copy';
import { assemblePalette, onInstall, runDaily } from './daily';
import { pickCommunity } from './promote';

const DAY = 86_400_000;
const MON = Date.UTC(2026, 11, 7); // Monday
const WED = Date.UTC(2026, 11, 9);

function setup(over: Partial<RedditSettings> = {}, at = MON) {
  const kv = new MemoryKv();
  const reddit = new FakeReddit(over);
  let t = at;
  const deps: Deps = { kv, reddit, realtime: new FakeRealtime(), ctx: () => fakeCtx(), now: () => t };
  return { kv, reddit, deps, advance: (ms: number) => (t += ms) };
}

let seq = 0;
async function pend(deps: Deps, o: { text?: string; x: number; plays: number; mean: number; status?: CueRec['status']; approved?: boolean; y?: number }) {
  const id = `u${++seq}`;
  const pt: Pt = { x: o.x, y: o.y ?? 0.5 };
  const c: CueRec = {
    id, text: o.text ?? `word${seq}`, hex: fieldHex(pt), pt, tier: 2, source: 'community', status: o.status ?? 'pending',
    authorId: 't2_x', authorName: 'maple_moth', plays: o.plays, sumMatch: o.mean * o.plays, createdAt: seq,
  };
  if (o.approved !== undefined) c.approved = o.approved;
  await putCue(deps.kv, c);
  await deps.kv.zAdd(keys.poolPending, { member: id, score: seq });
  return id;
}

describe('runDaily', () => {
  it('twice → one post and one sticky', async () => {
    const { deps, reddit } = setup();
    await onInstall(deps);
    const again = await runDaily(deps);
    expect(again).toEqual({ day: 1, created: false });
    expect(reddit.posts).toHaveLength(1);
    expect(reddit.stickies).toHaveLength(1);
    expect(reddit.stickies[0]?.text).toBe(STICKY_TEXT);
    expect(reddit.posts[0]?.title).toBe('Stipple #1 · Monday, Dec 7');
    expect(reddit.posts[0]?.textFallback.length).toBeLessThanOrEqual(1500);
    expect(reddit.posts[0]?.textFallback).toContain('1. ');
    expect(reddit.posts[0]?.textFallback).toContain('— house cue');
  });

  it('concurrent fires post once (lock)', async () => {
    const { deps, reddit } = setup();
    await onInstall(deps);
    const { deps: d2 } = setup();
    d2.kv = deps.kv;
    d2.reddit = reddit;
    deps.now = () => MON + DAY;
    d2.now = deps.now;
    const r = await Promise.all([runDaily(deps), runDaily(d2)]);
    expect(r.filter((x) => x.created)).toHaveLength(1);
    expect(reddit.posts).toHaveLength(2);
  });

  it('failed post leaves nothing behind and the next run retries', async () => {
    const { deps, reddit, kv } = setup();
    const orig = reddit.submitDailyPost.bind(reddit);
    let fail = true;
    reddit.submitDailyPost = async (a) => {
      if (fail) throw new Error('reddit down');
      return orig(a);
    };
    await expect(onInstall(deps)).rejects.toThrow();
    expect(await getDay(kv, 1)).toBeUndefined();
    expect(await kv.zCard(keys.bankUsed)).toBe(0);
    expect(await kv.zCard(keys.atlas)).toBe(0);
    fail = false;
    expect(await runDaily(deps)).toEqual({ day: 1, created: true });
    expect(reddit.posts).toHaveLength(1);
  });

  it('onInstall keeps an existing epoch', async () => {
    const { deps, kv, advance } = setup();
    await onInstall(deps);
    advance(3 * DAY);
    await onInstall(deps);
    expect((await getMeta(kv)).epoch).toBe(MON);
    expect((await getDay(kv, 4))?.postId).toBeDefined();
  });
});

describe('assemblePalette', () => {
  it('Monday with no community cues → tiers 1,1,1,2,2 from the bank, in bank order', async () => {
    const { deps, kv } = setup();
    await onInstall(deps);
    const day = await getDay(kv, 1);
    const cues = await Promise.all((day?.cueIds ?? []).map((id) => getCue(kv, id)));
    expect(cues.map((c) => c?.tier)).toEqual([1, 1, 1, 2, 2]);
    expect(cues.every((c) => c?.source === 'house' && c.status === 'featured' && c.day === 1)).toBe(true);
    // Bank order carries the hue spread; near-duplicates are skipped, never reordered.
    const t1 = bank.filter((b) => b.tier === 1).map((b) => b.id);
    const got = (day?.cueIds ?? []).slice(0, 3).map((id) => t1.indexOf(id));
    expect(got).toEqual([...got].sort((a, b) => a - b));
    expect(got[0]).toBe(0);
    for (const id of day?.cueIds ?? []) expect(await kv.zScore(keys.atlas, id)).toBe(1);
  });

  it('no two cues on a day within ΔE 0.08', async () => {
    const { deps, kv } = setup();
    for (let i = 0; i < 30; i++) {
      const ids = await assemblePalette(deps, i + 1);
      const cs = await Promise.all(ids.map((id) => getCue(kv, id)));
      for (let a = 0; a < cs.length; a++)
        for (let b = a + 1; b < cs.length; b++) expect(deltaE(cs[a]!.pt, cs[b]!.pt)).toBeGreaterThanOrEqual(0.08);
    }
  });

  it('reuse after exhaustion makes a fresh id and keeps the old cue untouched', async () => {
    const { deps, kv } = setup();
    const t1 = bank.filter((b) => b.tier === 1);
    // Mark all tier-1 bank cues used, first one least recently.
    await kv.zAdd(keys.bankUsed, ...t1.map((b, i) => ({ member: b.id, score: i + 1 })));
    await putCue(kv, { id: t1[0]!.id, text: t1[0]!.text, hex: t1[0]!.hex, pt: t1[0]!.pt, tier: 1, source: 'house', status: 'featured', plays: 7, sumMatch: 500, day: 1, createdAt: 0 });
    const ids = await assemblePalette(deps, 50);
    const reused = ids.filter((id) => id.includes('~'));
    expect(reused.length).toBeGreaterThan(0);
    expect(reused[0]).toBe(`${t1[0]!.id}~50`);
    const fresh = await getCue(kv, reused[0]!);
    expect(fresh?.plays).toBe(0);
    expect(fresh?.day).toBe(50);
    expect((await getCue(kv, t1[0]!.id))?.plays).toBe(7);
  });

  it('community cues: means 85 and 55 → tier 1 and tier 3 slots, stamped with day, removed from pool', async () => {
    const { deps, kv } = setup({}, WED);
    const hi = await pend(deps, { x: 0.1, plays: 6, mean: 85 });
    const lo = await pend(deps, { x: 0.6, plays: 9, mean: 55 });
    const n = 1;
    await onInstall(deps);
    const day = await getDay(kv, n);
    expect(day?.cueIds).toContain(hi);
    expect(day?.cueIds).toContain(lo);
    const h = await getCue(kv, hi);
    const l = await getCue(kv, lo);
    expect(h).toMatchObject({ status: 'featured', day: n, tier: 1 });
    expect(l).toMatchObject({ status: 'featured', day: n, tier: 3 });
    expect(day?.cueIds.indexOf(hi)).toBe(0);
    expect(day?.cueIds.indexOf(lo)).toBe(4);
    expect(await kv.zScore(keys.poolPending, hi)).toBeUndefined();
    expect(await kv.zScore(keys.atlas, lo)).toBe(n);
    expect(deps.reddit && (await (deps.reddit as FakeReddit).posts[0]?.textFallback)).toContain('cue by u/maple_moth');
  });
});

describe('pickCommunity', () => {
  it('skips plays below minPlays, flagged, and unapproved when approval is required', async () => {
    const { deps } = setup();
    const ok = await pend(deps, { x: 0.1, plays: 5, mean: 70 });
    await pend(deps, { x: 0.3, plays: 4, mean: 90 });
    await pend(deps, { x: 0.5, plays: 10, mean: 90, status: 'flagged' });
    expect((await pickCommunity(deps, 1)).map((c) => c.id)).toEqual([ok]);

    const s = setup({ requireApproval: true });
    await pend(s.deps, { x: 0.1, plays: 8, mean: 80 });
    const yes = await pend(s.deps, { x: 0.4, plays: 8, mean: 75, approved: true });
    expect((await pickCommunity(s.deps, 1)).map((c) => c.id)).toEqual([yes]);
  });

  it('hue rule drops the second of x=0.30 and x=0.33', async () => {
    const { deps } = setup();
    const a = await pend(deps, { x: 0.3, plays: 6, mean: 90 });
    await pend(deps, { x: 0.33, plays: 6, mean: 85 });
    const c = await pend(deps, { x: 0.7, plays: 6, mean: 80 });
    expect((await pickCommunity(deps, 1)).map((x) => x.id)).toEqual([a, c]);
  });

  it('hue gap is circular', async () => {
    const { deps } = setup();
    const a = await pend(deps, { x: 0.98, plays: 6, mean: 90 });
    await pend(deps, { x: 0.03, plays: 6, mean: 85 });
    expect((await pickCommunity(deps, 1)).map((x) => x.id)).toEqual([a]);
  });

  it('skips text seen in the atlas within 30 days', async () => {
    const { deps, kv } = setup();
    await putCue(kv, { id: 'old', text: 'dusk', hex: '#000000', pt: { x: 0.9, y: 0.5 }, tier: 1, source: 'house', status: 'featured', plays: 0, sumMatch: 0, day: 3, createdAt: 0 });
    await kv.zAdd(keys.atlas, { member: 'old', score: 3 });
    await pend(deps, { text: 'dusk', x: 0.1, plays: 6, mean: 90 });
    expect(await pickCommunity(deps, 20)).toHaveLength(0);
    expect(await pickCommunity(deps, 40)).toHaveLength(1);
  });

  it('caps at max', async () => {
    const { deps } = setup();
    for (const x of [0.1, 0.3, 0.5, 0.7, 0.9]) await pend(deps, { x, plays: 6, mean: 70 });
    expect(await pickCommunity(deps, 1)).toHaveLength(3);
    expect(await pickCommunity(deps, 1, 2)).toHaveLength(2);
  });
});
