import { describe, expect, it } from 'vitest';
import { fieldHex } from '../../shared/field';
import type { Pt } from '../../shared/field';
import { isoWeek } from '../../shared/day';
import { deltaE } from '../../shared/score';
import { bank } from '../content/bank';
import type { BankCue } from '../content/bank';
import { assemblePalette } from '../jobs/daily';
import { pickCommunity } from '../jobs/promote';
import type { Deps } from '../ports';
import { keys } from '../store/keys';
import { FakeRealtime, FakeReddit, MemoryKv, fakeCtx } from '../store/memory';
import { centroid, getCue, putCue, putDay, setEpoch, storeGuess } from '../store/repo';
import type { CueRec } from '../store/repo';
import { atlas } from './atlas';
import { board } from './boards';
import { HttpError } from './errors';
import { flag } from './flags';
import { setFlair } from './flair';
import { deal, submitCue } from './give';
import { freshGuess, nextFresh } from './fresh';
import { submitGuess } from './guess';
import { modAction, modAddHouse, modQueue } from './mod';
import { share, shareText, subscribe } from './share';
import { getToday } from './today';

const HOUR = 3_600_000;
const DAY = 86_400_000;
const EPOCH = Date.UTC(2026, 11, 7);
const ALICE = 't2_alice';
const BOB = 't2_bob';
const CARA = 't2_cara';

function world(today = 1, settings = {}) {
  const kv = new MemoryKv();
  const reddit = new FakeReddit(settings);
  const clock = { now: EPOCH + (today - 1) * DAY + HOUR };
  const base: Deps = { kv, reddit, realtime: new FakeRealtime(), ctx: () => fakeCtx({ userId: ALICE, username: 'alice' }), now: () => clock.now };
  const as = (uid?: string): Deps => ({ ...base, ctx: () => fakeCtx(uid ? { userId: uid, username: uid.replace('t2_', '') } : {}) });
  return { kv, reddit, clock, d: base, as };
}

const fromBank = (b: BankCue, over: Partial<CueRec> = {}): CueRec => ({
  id: b.id, text: b.text, hex: b.hex, pt: b.pt, tier: b.tier, source: 'house', status: 'featured', plays: 0, sumMatch: 0, createdAt: 0, ...over,
});

async function seed(kv: MemoryKv, n: number, cues: CueRec[]) {
  await setEpoch(kv, EPOCH);
  for (const c of cues) await putCue(kv, { ...c, day: c.day ?? n });
  await putDay(kv, n, { n, cueIds: cues.map((c) => c.id), createdAt: EPOCH + (n - 1) * DAY, commentId: `t1_sticky${n}` });
  for (const c of cues) await kv.zAdd(keys.atlas, { member: c.id, score: n });
}
const palette = (offset = 0) => bank.slice(offset, offset + 5).map((b) => fromBank(b));

let seq = 0;
async function pend(kv: MemoryKv, o: Partial<CueRec> & { authorId?: string } = {}): Promise<string> {
  const id = `p${++seq}`;
  const pt: Pt = o.pt ?? { x: 0.5, y: 0.5 };
  await putCue(kv, {
    id, text: 'ember', hex: fieldHex(pt), pt, tier: 2, source: 'community', status: 'pending', authorId: BOB, authorName: 'bob',
    plays: 0, sumMatch: 0, createdAt: seq, ...o,
  });
  await kv.zAdd(keys.poolPending, { member: id, score: o.createdAt ?? seq });
  return id;
}

async function code(p: Promise<unknown>): Promise<number> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpError) return e.status;
    throw e;
  }
  return 0;
}

describe('deal + submitCue', () => {
  it('deals 3 well-spread options away from today targets, max 5 deals a day', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    for (let i = 0; i < 5; i++) {
      const r = await deal(w.d);
      expect(r.options).toHaveLength(3);
      expect(r.cuesLeft).toBe(3);
      for (const o of r.options) {
        expect(o.pt.y).toBeGreaterThanOrEqual(0.06);
        expect(o.pt.y).toBeLessThanOrEqual(0.94);
        for (const c of palette()) expect(deltaE(o.pt, c.pt)).toBeGreaterThanOrEqual(0.1);
      }
      for (const [a, b] of [[0, 1], [0, 2], [1, 2]] as const) {
        const d = Math.abs(r.options[a]!.pt.x - r.options[b]!.pt.x);
        expect(Math.min(d, 1 - d)).toBeGreaterThanOrEqual(0.15);
      }
    }
    expect(await code(deal(w.d))).toBe(429);
    expect(await code(deal(w.as()))).toBe(401);
  });

  it('expired or unknown token -> expired (by createdAt, not TTL); tokens are single use', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    const r = await deal(w.d);
    const tok = r.options[0]!.token;
    expect(await submitCue(w.d, { token: 'nope', text: 'ember' })).toEqual({ ok: false, reason: 'expired' });
    w.clock.now += 3600_000 + 1000;
    expect(await submitCue(w.d, { token: tok, text: 'ember' })).toEqual({ ok: false, reason: 'expired' });
    w.clock.now -= 1000_000;
    const ok = await submitCue(w.d, { token: tok, text: 'ember' });
    expect(ok.ok).toBe(true);
    expect(await submitCue(w.d, { token: tok, text: 'ember' })).toEqual({ ok: false, reason: 'expired' });
  });

  it('creates a pending community cue in the pool; a 4th cue in a day -> limit', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    const ids: string[] = [];
    for (const t of ['ember', 'quiet', 'harbor']) {
      const r = await deal(w.d);
      const res = await submitCue(w.d, { token: r.options[0]!.token, text: t });
      expect(res.ok).toBe(true);
      if (res.ok) ids.push(res.cueId);
    }
    const c = await getCue(w.kv, ids[0]!);
    expect(c).toMatchObject({ source: 'community', status: 'pending', authorId: ALICE, authorName: 'alice', text: 'ember' });
    expect(await w.kv.zScore(keys.poolPending, ids[0]!)).toBeDefined();
    const r4 = await deal(w.d);
    expect(r4.cuesLeft).toBe(0);
    expect(await submitCue(w.d, { token: r4.options[0]!.token, text: 'lantern' })).toEqual({ ok: false, reason: 'limit' });
  });

  it('rejects bad text with the reason, keeps the token; validates the body', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    const r = await deal(w.d);
    const tok = r.options[0]!.token;
    expect(await submitCue(w.d, { token: tok, text: 'red' })).toEqual({ ok: false, reason: 'colour-word' });
    expect(await submitCue(w.d, { token: tok, text: 'qzxv' })).toEqual({ ok: false, reason: 'dictionary' });
    expect(await submitCue(w.d, { token: tok, text: 'one two three' })).toEqual({ ok: false, reason: 'length' });
    expect((await submitCue(w.d, { token: tok, text: ' Ember ' })).ok).toBe(true);
    expect(await code(submitCue(w.d, { token: 5, text: 'x' } as never))).toBe(400);
    expect(await code(submitCue(w.d, null as never))).toBe(400);
    expect(await code(submitCue(w.as(), { token: 'a', text: 'ember' }))).toBe(401);
  });
});

describe('nextFresh / freshGuess / flag', () => {
  it('never returns own cue, flagged-by-me, played, non-pending or saturated; oldest first; remaining', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    await pend(w.kv, { authorId: ALICE, authorName: 'alice' });
    const old = await pend(w.kv, { createdAt: 5 });
    const mid = await pend(w.kv, { createdAt: 6 });
    await pend(w.kv, { createdAt: 7, plays: 30 });
    const pf = await pend(w.kv, { createdAt: 8 });
    await w.kv.hSet(keys.cue(pf), { status: 'flagged' });
    const mine = await pend(w.kv, { createdAt: 9 });
    await flag(w.d, mine);
    const r = await nextFresh(w.d);
    expect(r.cue?.id).toBe(old);
    expect(r.remaining).toBe(1);
    await freshGuess(w.d, { cueId: old, x: 0.5, y: 0.5 });
    const r2 = await nextFresh(w.d);
    expect(r2.cue?.id).toBe(mid);
    expect(r2.remaining).toBe(0);
    await freshGuess(w.d, { cueId: mid, x: 0.5, y: 0.5 });
    expect(await nextFresh(w.d)).toEqual({ cue: null, remaining: 0 });
    expect(await code(nextFresh(w.as()))).toBe(401);
  });

  it('freshGuess stores a normal dot: total null, streak unchanged, no double count, rules', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    const id = await pend(w.kv, { pt: { x: 0.5, y: 0.5 } });
    const a = await freshGuess(w.d, { cueId: id, x: 0.52, y: 0.5 });
    expect(a.total).toBeNull();
    expect(a.percentile).toBeNull();
    expect(a.streak).toBe(0);
    expect(a.result).toMatchObject({ cueId: id, via: 'fresh', target: { x: 0.5, y: 0.5 } });
    expect(a.crowd.n).toBe(0);
    expect((await getCue(w.kv, id))?.plays).toBe(1);
    const again = await freshGuess(w.d, { cueId: id, x: 0.9, y: 0.1 });
    expect(again.result.match).toBe(a.result.match);
    expect((await getCue(w.kv, id))?.plays).toBe(1);
    // other user's dot counts toward the crowd the first sees
    const b = await freshGuess(w.as(CARA), { cueId: id, x: 0.4, y: 0.5 });
    expect(b.crowd.n).toBe(1);
    expect(await code(freshGuess(w.as(BOB), { cueId: id, x: 0.4, y: 0.5 }))).toBe(403);
    const feat = await pend(w.kv);
    await w.kv.hSet(keys.cue(feat), { status: 'featured' });
    expect(await code(freshGuess(w.d, { cueId: feat, x: 0.4, y: 0.5 }))).toBe(409);
    expect(await code(freshGuess(w.d, { cueId: 'zzz', x: 0.4, y: 0.5 }))).toBe(404);
    expect(await code(freshGuess(w.d, { cueId: id, x: 0.4, y: 3 }))).toBe(400);
    expect(await code(freshGuess(w.d, { cueId: 5, x: 0.4, y: 0.2 } as never))).toBe(400);
    expect(await code(freshGuess(w.as(), { cueId: id, x: 0.4, y: 0.5 }))).toBe(401);
  });

  it('3 flags (limit 3) -> flagged, out of the pool and nextFresh; one flag per user', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    const id = await pend(w.kv);
    await flag(w.as(ALICE), id);
    await flag(w.as(ALICE), id);
    expect((await getCue(w.kv, id))?.status).toBe('pending');
    await flag(w.as(CARA), id);
    expect((await getCue(w.kv, id))?.status).toBe('pending');
    const last = await flag(w.as('t2_dan'), id);
    expect(last.flagged).toBe(true);
    expect((await getCue(w.kv, id))?.status).toBe('flagged');
    expect(await w.kv.zScore(keys.poolPending, id)).toBeUndefined();
    expect((await nextFresh(w.as('t2_eve'))).cue).toBeNull();
    expect(await code(flag(w.as(), id))).toBe(401);
    expect(await code(flag(w.d, 'nope'))).toBe(404);
  });
});

describe('cuegiver points + boards', () => {
  it('author earns the match for a new same-day dot on their featured cue only', async () => {
    const w = world();
    const cues = palette();
    cues[1] = { ...cues[1]!, id: 'comm1', text: 'ember', source: 'community', authorId: BOB, authorName: 'bob', pt: { x: 0.5, y: 0.5 } };
    await seed(w.kv, 1, cues);
    const a = await submitGuess(w.as(ALICE), { day: 1, slot: 0, x: 0.1, y: 0.5 });
    const b = await submitGuess(w.as(ALICE), { day: 1, slot: 1, x: 0.5, y: 0.5 });
    expect(a.result.match).toBeGreaterThanOrEqual(0);
    const wk = keys.weekBoard(isoWeek(w.clock.now));
    expect(await w.kv.zScore(wk, BOB)).toBe(b.result.match);
    expect(await w.kv.zScore(wk, ALICE)).toBeUndefined();
    await submitGuess(w.as(ALICE), { day: 1, slot: 1, x: 0.5, y: 0.5 });
    expect(await w.kv.zScore(wk, BOB)).toBe(b.result.match);
    // late dot (archive) gives nothing
    w.clock.now += DAY;
    await seed(w.kv, 2, palette(10));
    await submitGuess(w.as(CARA), { day: 1, slot: 0, x: 0.1, y: 0.5 });
    await submitGuess(w.as(CARA), { day: 1, slot: 1, x: 0.5, y: 0.5 });
    expect(await w.kv.zScore(keys.weekBoard(isoWeek(w.clock.now)), BOB)).toBe(b.result.match);
  });

  it('isoWeek is a UTC ISO week string', () => {
    expect(isoWeek(Date.UTC(2026, 11, 7))).toBe('2026-W50');
    expect(isoWeek(Date.UTC(2027, 0, 3))).toBe('2026-W53');
    expect(isoWeek(Date.UTC(2027, 0, 4))).toBe('2027-W01');
  });

  it('day board: top 10 plus you; givers board for this week', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    for (let i = 0; i < 12; i++) {
      await w.kv.hSet(keys.user(`t2_u${i}`), { name: `u${i}` });
      await w.kv.zAdd(keys.board(1), { member: `t2_u${i}`, score: 100 + i });
    }
    await w.kv.hSet(keys.user(ALICE), { name: 'alice' });
    await w.kv.zAdd(keys.board(1), { member: ALICE, score: 5 });
    const rows = await board(w.d, 'day');
    expect(rows).toHaveLength(11);
    expect(rows[0]).toMatchObject({ rank: 1, name: 'u11', value: 111 });
    expect(rows[10]).toMatchObject({ rank: 13, name: 'alice', value: 5, you: true });
    const anon = await board(w.as(), 'day');
    expect(anon).toHaveLength(10);
    expect(anon.some((r) => r.you)).toBe(false);
    await w.kv.zAdd(keys.weekBoard(isoWeek(w.clock.now)), { member: BOB, score: 40 }, { member: CARA, score: 90 });
    await w.kv.hSet(keys.user(BOB), { name: 'bob' });
    await w.kv.hSet(keys.user(CARA), { name: 'cara' });
    const g = await board(w.as(BOB), 'givers');
    expect(g.map((r) => r.name)).toEqual(['cara', 'bob']);
    expect(g[1]?.you).toBe(true);
    expect(await code(board(w.d, 'nope' as never))).toBe(400);
  });

  it('avatar comes from the cached snoovatar; failures give none', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    await w.kv.hSet(keys.user('t2_u'), { name: 'uu' });
    await w.kv.zAdd(keys.board(1), { member: 't2_u', score: 50 });
    w.reddit.avatars.set('uu', 'https://img/uu.png');
    expect((await board(w.d, 'day'))[0]?.avatarUrl).toBe('https://img/uu.png');
    w.reddit.avatars.set('uu', 'https://img/changed.png');
    expect((await board(w.d, 'day'))[0]?.avatarUrl).toBe('https://img/uu.png');
    const w2 = world();
    await seed(w2.kv, 1, palette());
    await w2.kv.hSet(keys.user('t2_u'), { name: 'uu' });
    await w2.kv.zAdd(keys.board(1), { member: 't2_u', score: 50 });
    w2.reddit.snoovatar = async () => {
      throw new Error('down');
    };
    expect((await board(w2.d, 'day'))[0]?.avatarUrl).toBeUndefined();
  });

  it('getToday fills the community author avatar (cached 24h)', async () => {
    const w = world();
    const cues = palette();
    cues[0] = { ...cues[0]!, id: 'comm1', source: 'community', authorId: BOB, authorName: 'bob' };
    await seed(w.kv, 1, cues);
    w.reddit.avatars.set('bob', 'https://img/bob.png');
    const t = await getToday(w.d);
    expect(t.cues[0]?.author).toEqual({ name: 'bob', avatarUrl: 'https://img/bob.png' });
    w.reddit.avatars.delete('bob');
    expect((await getToday(w.d)).cues[0]?.author?.avatarUrl).toBe('https://img/bob.png');
    w.clock.now += 25 * HOUR; // day 2 not seeded; seed it with the same author cue
    await seed(w.kv, 2, [{ ...cues[0]!, day: 2 }, ...palette(20).slice(1)]);
    expect((await getToday(w.d)).cues[0]?.author?.avatarUrl).toBeUndefined();
  });
});

describe('atlas', () => {
  it('entries only for past days, newest first; at = target under 3 plays else centroid', async () => {
    const w = world(3);
    const a = fromBank(bank[0]!, { id: 'a1', plays: 0, pt: { x: 0.2, y: 0.3 } });
    const b = fromBank(bank[1]!, { id: 'b1', plays: 0, pt: { x: 0.6, y: 0.6 } });
    await seed(w.kv, 1, [a]);
    await seed(w.kv, 2, [b]);
    await seed(w.kv, 3, [fromBank(bank[2]!, { id: 'today1' })]);
    await storeGuess(w.kv, 'a1', 'u1', { x: 0.25, y: 0.3 }, 80, 1);
    await storeGuess(w.kv, 'a1', 'u2', { x: 0.27, y: 0.3 }, 80, 1);
    let list = await atlas(w.d);
    expect(list.map((e) => e.cueId)).toEqual(['b1', 'a1']);
    expect(list[1]).toMatchObject({ plays: 2, day: 1, at: { x: 0.2, y: 0.3 }, target: { x: 0.2, y: 0.3 } });
    await storeGuess(w.kv, 'a1', 'u3', { x: 0.31, y: 0.3 }, 80, 1);
    list = await atlas(w.d);
    const cue = (await getCue(w.kv, 'a1'))!;
    expect(list[1]?.at).toEqual(centroid(cue));
    expect(list[1]?.at).not.toEqual(list[1]?.target);
  });

  it('carries the author name for community cues', async () => {
    const w = world(2);
    await seed(w.kv, 1, [fromBank(bank[0]!, { id: 'c1', source: 'community', authorId: BOB, authorName: 'bob' })]);
    expect((await atlas(w.d))[0]?.author).toBe('bob');
  });
});

describe('mod desk', () => {
  it('every call is 403 for a non-mod', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    const id = await pend(w.kv);
    expect(await code(modQueue(w.d))).toBe(403);
    expect(await code(modAction(w.d, { id, action: 'approve' }))).toBe(403);
    expect(await code(modAddHouse(w.d, { hex: '#336699', text: 'ember', tier: 2 }))).toBe(403);
    expect(await code(modQueue(w.as()))).toBe(401);
  });

  it('queue, approve, remove, restore, feature', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    w.reddit.moderators.add('alice');
    const id = await pend(w.kv, { plays: 4, sumMatch: 240 });
    const q = await modQueue(w.d);
    expect(q.pending).toEqual([{ id, text: 'ember', hex: fieldHex({ x: 0.5, y: 0.5 }), author: 'bob', plays: 4, mean: 60, flags: 0 }]);
    await modAction(w.d, { id, action: 'approve' });
    expect((await getCue(w.kv, id))?.approved).toBe(true);
    await modAction(w.d, { id, action: 'remove' });
    expect((await getCue(w.kv, id))?.status).toBe('removed');
    expect(await w.kv.zScore(keys.poolPending, id)).toBeUndefined();
    await flag(w.as(CARA), id).catch(() => undefined);
    await modAction(w.d, { id, action: 'restore' });
    expect((await getCue(w.kv, id))?.status).toBe('pending');
    expect(await w.kv.zScore(keys.poolPending, id)).toBeDefined();
    expect(await code(modAction(w.d, { id: 'nope', action: 'approve' }))).toBe(404);
    expect(await code(modAction(w.d, { id, action: 'zap' as never }))).toBe(400);
  });

  it('flagged cues show in the queue; restore clears flags', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    w.reddit.moderators.add('alice');
    const id = await pend(w.kv);
    for (const u of [CARA, 't2_dan', 't2_eve']) await flag(w.as(u), id);
    const q = await modQueue(w.d);
    expect(q.pending).toHaveLength(0);
    expect(q.flagged.map((c) => c.id)).toEqual([id]);
    expect(q.flagged[0]?.flags).toBe(3);
    await modAction(w.d, { id, action: 'restore' });
    expect((await modQueue(w.d)).flagged).toHaveLength(0);
    expect(await w.kv.hLen(keys.flags(id))).toBe(0);
  });

  it('feature sets forced: pickCommunity takes it despite minPlays and approval', async () => {
    const w = world(1, { requireApproval: true });
    await seed(w.kv, 1, palette());
    w.reddit.moderators.add('alice');
    const id = await pend(w.kv, { plays: 0 });
    expect(await pickCommunity(w.d, 2)).toHaveLength(0);
    await modAction(w.d, { id, action: 'feature' });
    const c = await getCue(w.kv, id);
    expect(c?.approved).toBe(true);
    expect(c?.forced).toBe(true);
    expect((await pickCommunity(w.d, 2)).map((x) => x.id)).toEqual([id]);
  });

  it('modAddHouse validates and the assembler prefers a custom cue for its tier', async () => {
    const w = world();
    w.reddit.moderators.add('alice');
    await setEpoch(w.kv, EPOCH);
    expect(await code(modAddHouse(w.d, { hex: '#336699', text: 'zzqq', tier: 2 }))).toBe(400);
    expect(await code(modAddHouse(w.d, { hex: 'nothex', text: 'ember', tier: 2 }))).toBe(400);
    expect(await code(modAddHouse(w.d, { hex: '#336699', text: 'ember', tier: 4 as never }))).toBe(400);
    expect(await code(modAddHouse(w.d, { hex: '#808080', text: 'ember', tier: 2 }))).toBe(400);
    const r = await modAddHouse(w.d, { hex: '#3a6ea5', text: 'harbor', tier: 1 });
    expect(r.id).toBeTruthy();
    expect(await w.kv.zScore('bank:custom', r.id)).toBeDefined();
    const ids = await assemblePalette(w.d, 1);
    expect(ids).toContain(r.id);
    const got = await getCue(w.kv, r.id);
    expect(got).toMatchObject({ source: 'house', text: 'harbor', tier: 1 });
  });
});

describe('share, flair, subscribe', () => {
  it('shareText bands', () => {
    expect(shareText(12, 308, [95, 72, 41, 10, 90])).toBe('Stipple #12 · 308/500\n🟩🟨🟧🟥🟩');
  });

  async function finish(w: ReturnType<typeof world>, uid = ALICE) {
    for (let i = 0; i < 5; i++) await submitGuess(w.as(uid), { day: 1, slot: i, x: 0.3, y: 0.3 });
  }

  it('replies as the user to the sticky once, only when done', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    expect(await code(share(w.d, 1))).toBe(400);
    await finish(w);
    expect(await share(w.d, 1)).toEqual({ ok: true });
    expect(w.reddit.replies).toHaveLength(1);
    expect(w.reddit.replies[0]?.commentId).toBe('t1_sticky1');
    expect(w.reddit.replies[0]?.text).toMatch(/^Stipple #1 · \d+\/500\n[🟩🟨🟧🟥]{5}$/u);
    expect(await code(share(w.d, 1))).toBe(409);
    expect(await code(share(w.as(), 1))).toBe(401);
    expect(await code(share(w.d, 'x' as never))).toBe(400);
  });

  it('409 without a sticky, and a failed reply can be retried', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    await putDay(w.kv, 1, { n: 1, cueIds: palette().map((c) => c.id), createdAt: EPOCH });
    await finish(w);
    expect(await code(share(w.d, 1))).toBe(409);
    await putDay(w.kv, 1, { n: 1, cueIds: palette().map((c) => c.id), createdAt: EPOCH, commentId: 't1_s' });
    w.reddit.replyAsUser = async () => {
      throw new Error('boom');
    };
    await expect(share(w.d, 1)).rejects.toThrow('boom');
    w.reddit.replyAsUser = async (c, t) => {
      w.reddit.replies.push({ commentId: c, text: t });
    };
    expect(await share(w.d, 1)).toEqual({ ok: true });
  });

  it('flair: opt-in sets the text, re-applied on completion, errors swallowed', async () => {
    const w = world();
    const cues = palette();
    await seed(w.kv, 1, cues);
    await setFlair(w.d, true);
    expect(w.reddit.flairs.at(-1)).toEqual({ username: 'alice', text: '🔥 0' });
    await pend(w.kv, { authorId: ALICE, authorName: 'alice', status: 'featured' });
    await w.kv.zAdd(keys.userCues(ALICE), { member: `p${seq}`, score: 1 });
    await finish(w);
    expect(w.reddit.flairs.at(-1)).toEqual({ username: 'alice', text: '🔥 1 · ✎ 1' });
    // not opted in -> no flair call
    const n = w.reddit.flairs.length;
    await finish(w, BOB);
    expect(w.reddit.flairs).toHaveLength(n);
    // flair failure never fails the guess
    w.reddit.setUserFlair = async () => {
      throw new Error('flair down');
    };
    await w.kv.hSet(keys.user(CARA), { flair: '1' });
    await finish(w, CARA);
    expect((await getToday(w.as(CARA))).total).not.toBeNull();
    expect(await code(setFlair(w.as(), true))).toBe(401);
  });

  it('subscribe calls the port as the user, 401 logged out', async () => {
    const w = world();
    await subscribe(w.d);
    expect(w.reddit.subscribes).toBe(1);
    expect(await code(subscribe(w.as()))).toBe(401);
  });
});

describe('fix round 1', () => {
  it('repeat guess on a finished day does not re-apply flair', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    await setFlair(w.d, true);
    for (let i = 0; i < 5; i++) await submitGuess(w.d, { day: 1, slot: i, x: 0.3, y: 0.3 });
    const n = w.reddit.flairs.length;
    await submitGuess(w.d, { day: 1, slot: 4, x: 0.3, y: 0.3 });
    await getToday(w.d);
    expect(w.reddit.flairs).toHaveLength(n);
  });

  it('freshGuess rejects a saturated cue (409) and one the caller flagged (403); repeats still return the stored dot', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    const full = await pend(w.kv, { plays: 30 });
    expect(await code(freshGuess(w.d, { cueId: full, x: 0.4, y: 0.5 }))).toBe(409);
    const f = await pend(w.kv);
    await flag(w.d, f);
    expect(await code(freshGuess(w.d, { cueId: f, x: 0.4, y: 0.5 }))).toBe(403);
    const ok = await pend(w.kv);
    const a = await freshGuess(w.d, { cueId: ok, x: 0.4, y: 0.5 });
    await w.kv.hSet(keys.cue(ok), { plays: '30' });
    expect((await freshGuess(w.d, { cueId: ok, x: 0.9, y: 0.9 })).result.match).toBe(a.result.match);
  });

  it('snoovatar failures are cached for ~10 minutes', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    await w.kv.hSet(keys.user('t2_u'), { name: 'uu' });
    await w.kv.zAdd(keys.board(1), { member: 't2_u', score: 50 });
    let calls = 0;
    w.reddit.snoovatar = async () => {
      calls++;
      throw new Error('down');
    };
    await board(w.d, 'day');
    await board(w.d, 'day');
    expect(calls).toBe(1);
    w.clock.now += 11 * 60_000;
    await board(w.d, 'day');
    expect(calls).toBe(2);
  });

  it('day counters get a cleanup expiry', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    const r = await deal(w.d);
    await submitCue(w.d, { token: r.options[0]!.token, text: 'ember' });
    expect(w.kv.expires.has(keys.dealCount(1, ALICE))).toBe(true);
    expect(w.kv.expires.has(keys.cueDay(1, ALICE))).toBe(true);
  });

  it('a forced cue takes any open slot whatever its tier', async () => {
    const w = world(1, { minPlays: 5 });
    w.reddit.moderators.add('alice');
    await setEpoch(w.kv, EPOCH); // Monday: tiers 1,1,1,2,2
    const id = await pend(w.kv, { plays: 0, tier: 3 });
    await modAction(w.d, { id, action: 'feature' });
    const ids = await assemblePalette(w.d, 1);
    expect(ids).toContain(id);
    expect((await getCue(w.kv, id))?.status).toBe('featured');
  });
});
