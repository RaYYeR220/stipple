import { describe, expect, it, vi } from 'vitest';
import { fieldHex } from '../../shared/field';
import type { Pt } from '../../shared/field';
import { deltaE, matchPct, percentile } from '../../shared/score';
import { detectSplit } from '../../shared/split';
import type { GuessRequest } from '../../shared/types';
import { bank } from '../content/bank';
import type { BankCue } from '../content/bank';
import type { Deps, Kv } from '../ports';
import { keys } from '../store/keys';
import { FakeRealtime, FakeReddit, MemoryKv, fakeCtx } from '../store/memory';
import { getCue, putCue, putDay, setEpoch, storeGuess } from '../store/repo';
import type { CueRec } from '../store/repo';
import { getCard } from './card';
import { SPLIT_CAP, crowdSnapshot, getCrowd, strideSample } from './crowdView';
import { HttpError } from './errors';
import { submitGuess } from './guess';
import { MOD_TTL_MS, getToday } from './today';

// Pass-through spy so the cap on detectSplit's input size can be asserted.
vi.mock('../../shared/split', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../shared/split')>();
  return { ...mod, detectSplit: vi.fn(mod.detectSplit) };
});

const HOUR = 3_600_000;
const DAY = 86_400_000;
const EPOCH = Date.UTC(2026, 11, 7); // a Monday
const ALICE = 't2_alice';
const BOB = 't2_bob';

const fromBank = (b: BankCue, over: Partial<CueRec> = {}): CueRec => ({
  id: b.id,
  text: b.text,
  hex: b.hex,
  pt: b.pt,
  tier: b.tier,
  source: 'house',
  status: 'featured',
  plays: 0,
  sumMatch: 0,
  createdAt: 0,
  ...over,
});
const palette = (offset = 0): CueRec[] => bank.slice(offset, offset + 5).map((b) => fromBank(b));

function world(today = 1) {
  const kv = new MemoryKv();
  const reddit = new FakeReddit();
  const realtime = new FakeRealtime();
  const clock = { now: EPOCH + (today - 1) * DAY + HOUR };
  const base: Deps = { kv, reddit, realtime, ctx: () => fakeCtx({ userId: ALICE, username: 'alice' }), now: () => clock.now };
  /** Same world, seen by another user (or logged out with no uid). */
  const as = (uid?: string): Deps => ({ ...base, ctx: () => fakeCtx(uid ? { userId: uid, username: uid.replace('t2_', '') } : {}) });
  return { kv, reddit, realtime, clock, d: base, as };
}

/** Seeds day n; like the daily job, every palette cue records the day it ran. */
async function seed(kv: MemoryKv, n: number, cues: CueRec[]) {
  await setEpoch(kv, EPOCH);
  for (const c of cues) await putCue(kv, { ...c, day: c.day ?? n });
  await putDay(kv, n, { n, cueIds: cues.map((c) => c.id), createdAt: EPOCH + (n - 1) * DAY });
}

const guess = (d: Deps, slot: number, p: Pt, day = 1) => submitGuess(d, { day, slot, x: p.x, y: p.y });
const pts: Pt[] = [
  { x: 0.3, y: 0.2 },
  { x: 0.81, y: 0.55 },
  { x: 0.16, y: 0.4 },
  { x: 0.4, y: 0.45 },
  { x: 0.02, y: 0.15 },
];

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpError) return e.status;
    throw e;
  }
  return 200;
}

const WRITES = new Set(['set', 'del', 'incrBy', 'expire', 'hSet', 'hSetNX', 'hIncrBy', 'hDel', 'zAdd', 'zRem', 'zIncrBy']);
/** Wraps a Kv and records every write as `method key`. */
function recording(kv: Kv): { kv: Kv; writes: string[] } {
  const writes: string[] = [];
  const proxy = new Proxy(kv, {
    get(target, prop, receiver) {
      const v: unknown = Reflect.get(target, prop, receiver);
      if (typeof v !== 'function') return v;
      return (...args: unknown[]) => {
        if (WRITES.has(String(prop))) writes.push(`${String(prop)} ${String(args[0])}`);
        return (v as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return { kv: proxy, writes };
}

describe('getToday', () => {
  it('logged-out viewer gets cues and counts but no results and no targets', async () => {
    const w = world();
    const cues = palette();
    await seed(w.kv, 1, cues);
    await guess(w.as(BOB), 0, pts[0]!);
    const t = await getToday(w.as());
    expect(t.loggedIn).toBe(false);
    expect(t.isMod).toBe(false);
    expect(t.username).toBeUndefined();
    expect(t.results).toEqual([null, null, null, null, null]);
    expect(t.total).toBeNull();
    expect(t.percentile).toBeNull();
    expect(t.streak).toBe(0);
    expect(t.day).toBe(1);
    expect(t.label).toBe('Monday, Dec 7');
    expect(t.players).toBe(1);
    expect(t.dots).toBe(1);
    expect(t.cues.map((c) => c.text)).toEqual(cues.map((c) => c.text));
    expect(JSON.stringify(t)).not.toMatch(/"(target|pt|x|y|hex|guess)"/);
  });

  it('logged-in player sees username, mod flag and empty results', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    w.reddit.moderators.add('alice');
    const t = await getToday(w.d);
    expect(t.loggedIn).toBe(true);
    expect(t.username).toBe('alice');
    expect(t.isMod).toBe(true);
    expect(t.results).toEqual([null, null, null, null, null]);
  });

  it('asks Reddit whether the player moderates at most once per 10 minutes', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    const ask = vi.spyOn(w.reddit, 'isModerator');
    expect((await getToday(w.d)).isMod).toBe(false);
    expect(await w.kv.hGet(keys.user(ALICE), 'mod')).toBe('0');
    w.reddit.moderators.add('alice');
    w.clock.now += MOD_TTL_MS - 1;
    expect((await getToday(w.d)).isMod).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
    w.clock.now += 1;
    expect((await getToday(w.d)).isMod).toBe(true);
    expect((await getToday(w.d)).isMod).toBe(true);
    expect(ask).toHaveBeenCalledTimes(2);
    // Cached per player: another user is asked about on their own.
    expect((await getToday(w.as(BOB))).isMod).toBe(false);
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it('a failed moderator check is false and is asked again next time', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    w.reddit.moderators.add('alice');
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ask = vi.spyOn(w.reddit, 'isModerator').mockRejectedValueOnce(new Error('reddit down'));
    expect((await getToday(w.d)).isMod).toBe(false);
    expect(await w.kv.hGet(keys.user(ALICE), 'mod')).toBeUndefined();
    expect((await getToday(w.d)).isMod).toBe(true);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it('community cues carry their author; house cues do not', async () => {
    const w = world();
    const cues = palette();
    cues[1] = { ...cues[1]!, source: 'community', authorId: BOB, authorName: 'bob' };
    await seed(w.kv, 1, cues);
    const t = await getToday(w.d);
    expect(t.cues[1]).toEqual({ id: cues[1]!.id, text: cues[1]!.text, source: 'community', author: { name: 'bob' }, tier: cues[1]!.tier });
    expect(t.cues[0]!.author).toBeUndefined();
  });

  it('missing, future and malformed days', async () => {
    const w = world();
    expect(await status(getToday(w.d))).toBe(404); // no epoch yet
    await seed(w.kv, 1, palette());
    expect(await status(getToday(w.d, 2))).toBe(404); // future
    expect(await status(getToday(w.d, 0))).toBe(400);
    expect(await status(getToday(w.d, 1.5))).toBe(400);
    w.clock.now += 2 * DAY; // today = 3, day 3 never posted
    expect(await status(getToday(w.d))).toBe(404);
    expect((await getToday(w.d, 1)).day).toBe(1); // archive day still opens
  });
});

describe('submitGuess', () => {
  it('logged-out → 401, nothing stored', async () => {
    const w = world();
    const cues = palette();
    await seed(w.kv, 1, cues);
    expect(await status(guess(w.as(), 0, pts[0]!))).toBe(401);
    expect((await getCue(w.kv, cues[0]!.id))!.plays).toBe(0);
  });

  it('rejects malformed bodies with 400', async () => {
    const w = world();
    const cues = palette();
    await seed(w.kv, 1, cues);
    const bad: unknown[] = [
      null,
      'x',
      { day: 1, slot: 0, x: Number.NaN, y: 0.5 },
      { day: 1, slot: 0, x: Infinity, y: 0.5 },
      { day: 1, slot: 0, x: 0.5, y: Infinity },
      { day: 1, slot: 0, x: 0.5, y: 1.01 },
      { day: 1, slot: 0, x: 0.5, y: -0.01 },
      { day: 1, slot: 0, x: '0.5', y: 0.5 },
      { day: 1, slot: 0, y: 0.5 },
      { day: 1, slot: 5, x: 0.5, y: 0.5 },
      { day: 1, slot: -1, x: 0.5, y: 0.5 },
      { day: 1, slot: 0.5, x: 0.5, y: 0.5 },
      { day: 1, slot: '0', x: 0.5, y: 0.5 },
      { day: 0, slot: 0, x: 0.5, y: 0.5 },
      { day: 1.5, slot: 0, x: 0.5, y: 0.5 },
    ];
    for (const b of bad) expect(await status(submitGuess(w.d, b as GuessRequest)), JSON.stringify(b)).toBe(400);
    expect((await getCue(w.kv, cues[0]!.id))!.plays).toBe(0);
  });

  it('unknown or future day → 404', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    expect(await status(guess(w.d, 0, pts[0]!, 2))).toBe(404);
    expect(await status(guess(w.d, 0, pts[0]!, 7))).toBe(404);
  });

  it('x wraps around the hue seam; y is not clamped', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    const r = await guess(w.d, 0, { x: 1.25, y: 1 });
    expect(r.result.guess).toEqual({ x: 0.25, y: 1 });
  });

  it('slot order: slot 1 before slot 0 → 409; slot 3 before slot 2 → 409', async () => {
    const w = world();
    const cues = palette();
    await seed(w.kv, 1, cues);
    expect(await status(guess(w.d, 1, pts[1]!))).toBe(409);
    expect((await getCue(w.kv, cues[1]!.id))!.plays).toBe(0);
    await guess(w.d, 0, pts[0]!);
    await guess(w.d, 1, pts[1]!);
    expect(await status(guess(w.d, 3, pts[3]!))).toBe(409);
    expect((await getCue(w.kv, cues[3]!.id))!.plays).toBe(0);
  });

  it('slot 0 is scored on the server and the target is revealed with the result', async () => {
    const w = world();
    const cues = palette();
    await seed(w.kv, 1, cues);
    const g = pts[0]!;
    const r = await guess(w.d, 0, g);
    expect(r.result).toEqual({
      cueId: cues[0]!.id,
      guess: g,
      target: cues[0]!.pt,
      match: matchPct(deltaE(g, cues[0]!.pt)),
      percentile: null,
      via: 'play',
    });
    expect(r.total).toBeNull();
    expect(r.percentile).toBeNull();
    expect(r.streak).toBe(0);
    expect(r.crowd).toEqual({ n: 0, points: [], bins: new Array(64 * 32).fill(0), split: null, mean: null });
    const t = await getToday(w.d);
    expect(t.results[0]).toEqual(r.result);
    expect(t.results.slice(1)).toEqual([null, null, null, null]);
  });

  it('a repeated guess returns the stored result unchanged and counts nothing twice', async () => {
    const w = world();
    const cues = palette();
    await seed(w.kv, 1, cues);
    const first = await guess(w.d, 0, pts[0]!);
    // The crowd grows between the two requests.
    for (const u of ['t2_b', 't2_c', 't2_d']) await guess(w.as(u), 0, { x: 0.5, y: 0.5 });
    const second = await guess(w.d, 0, { x: 0.9, y: 0.9 });
    expect(second.result).toEqual(first.result);
    expect(second.crowd.n).toBe(3);
    expect((await getCue(w.kv, cues[0]!.id))!.plays).toBe(4);
    expect((await getToday(w.d)).dots).toBe(4);
    expect(w.realtime.sent).toHaveLength(4); // alice once + three others
    expect(await w.kv.hGet(keys.guesses(cues[0]!.id), ALICE)).toMatch(/^0\.3000,0\.2000,/);
  });

  it('concurrent duplicate submits resolve to the one stored guess', async () => {
    const w = world();
    const cues = palette();
    await seed(w.kv, 1, cues);
    const [a, b] = await Promise.all([guess(w.d, 0, pts[0]!), guess(w.d, 0, { x: 0.7, y: 0.7 })]);
    expect(b.result).toEqual(a.result);
    expect((await getCue(w.kv, cues[0]!.id))!.plays).toBe(1);
    expect((await getToday(w.d)).dots).toBe(1);
    expect(w.realtime.sent).toHaveLength(1);
  });

  it('hue wrap: a guess at x=0.99 for a target at x=0.01 scores as near', async () => {
    const w = world();
    const cues = palette();
    cues[0] = { ...cues[0]!, id: 'seam', text: 'seam', pt: { x: 0.01, y: 0.4 } };
    await seed(w.kv, 1, cues);
    const r = await guess(w.d, 0, { x: 0.99, y: 0.4 });
    expect(r.result.match).toBeGreaterThanOrEqual(85);
    expect(r.result.match).toBe(matchPct(deltaE({ x: 0.99, y: 0.4 }, { x: 0.01, y: 0.4 })));
  });

  it('publishes each new dot on the day channel; a realtime failure never fails the guess', async () => {
    const w = world();
    const cues = palette();
    await seed(w.kv, 1, cues);
    await guess(w.d, 0, pts[0]!);
    await guess(w.as(BOB), 0, pts[2]!);
    expect(w.realtime.sent).toEqual([
      { channel: 'day_1', msg: { cueId: cues[0]!.id, day: 1, dots: 1 } },
      { channel: 'day_1', msg: { cueId: cues[0]!.id, day: 1, dots: 2 } },
    ]);
    // The ping never carries a position: a stream of positions would centroid to today's target.
    for (const { msg } of w.realtime.sent) expect(Object.keys(msg as object).sort()).toEqual(['cueId', 'day', 'dots']);
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken: Deps = { ...w.d, realtime: { send: () => Promise.reject(new Error('realtime down')) } };
    const r = await guess(broken, 1, pts[1]!);
    expect(r.result.via).toBe('play');
    expect((await getCue(w.kv, cues[1]!.id))!.plays).toBe(1);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it('the crowd snapshot excludes your own dot; mean and percentile come from the others', async () => {
    const w = world();
    const cues = palette();
    await seed(w.kv, 1, cues);
    const target = cues[0]!.pt;
    const others: [string, Pt][] = [
      ['t2_b', { x: 0.25, y: 0.1 }],
      ['t2_c', { x: 0.6, y: 0.5 }],
      ['t2_d', { x: 0.27, y: 0.06 }],
    ];
    for (const [u, p] of others) await guess(w.as(u), 0, p);
    const mine = { x: 0.272, y: 0.05 };
    const r = await guess(w.d, 0, mine);
    const om = others.map(([, p]) => matchPct(deltaE(p, target)));
    expect(r.crowd.n).toBe(3);
    expect(r.crowd.points).toEqual(others.map(([, p]) => p));
    expect(r.crowd.points).not.toContainEqual(mine);
    expect(r.crowd.bins.reduce((s, v) => s + v, 0)).toBe(3);
    expect(r.crowd.mean).toBe(Math.round(om.reduce((s, v) => s + v, 0) / 3));
    expect(r.result.percentile).toBe(percentile(r.result.match, om));
    expect(r.result.percentile).not.toBeNull();
  });

  it('the author meets their own featured cue: slot pre-filled, day completes out of 500, streak counts', async () => {
    const w = world();
    const cues = palette();
    // 4 trial plays, sumMatch 290 → the author scores round(72.5) = 73.
    cues[2] = { ...cues[2]!, source: 'community', authorId: ALICE, authorName: 'alice', plays: 4, sumMatch: 290 };
    await seed(w.kv, 1, cues);
    const before = await getToday(w.d);
    expect(before.results[2]).toEqual({ cueId: cues[2]!.id, guess: null, target: cues[2]!.pt, match: 73, percentile: null, via: 'author' });
    expect(before.results.filter((r) => r !== null)).toHaveLength(1);

    const matches: number[] = [];
    let last;
    for (const k of [0, 1, 3, 4]) {
      last = await guess(w.d, k, pts[k]!);
      matches.push(last.result.match);
      if (k !== 4) expect(last.total).toBeNull();
    }
    const total = matches.reduce((s, v) => s + v, 0) + 73;
    expect(last!.total).toBe(total);
    expect(total).toBeLessThanOrEqual(500);
    expect(last!.streak).toBe(1);
    expect(await w.kv.zScore(keys.board(1), ALICE)).toBe(total);

    const after = await getToday(w.d);
    expect(after.total).toBe(total);
    expect(after.streak).toBe(1);
    expect(after.results[2]!.via).toBe('author');
    expect(after.results.every((r) => r !== null)).toBe(true);
    // The author never placed a dot on their own cue.
    expect(await w.kv.hGet(keys.guesses(cues[2]!.id), ALICE)).toBeUndefined();
    // Card strip: the author's slot shows their own target colour.
    const card = await getCard(w.d);
    expect(card.mine!.strip[2]).toBe(fieldHex(cues[2]!.pt));
    // A replay after completion changes nothing.
    const again = await guess(w.d, 4, { x: 0.5, y: 0.9 });
    expect(again.total).toBe(total);
    expect(await w.kv.zCard(keys.board(1))).toBe(1);
  });

  it('an author whose cue has no plays yet scores 70 on it', async () => {
    const w = world();
    const cues = palette();
    cues[0] = { ...cues[0]!, source: 'community', authorId: ALICE, authorName: 'alice' };
    await seed(w.kv, 1, cues);
    const r = await guess(w.d, 0, { x: 0.1, y: 0.1 });
    expect(r.result).toMatchObject({ via: 'author', guess: null, match: 70 });
    expect((await getCue(w.kv, cues[0]!.id))!.plays).toBe(0);
    expect(await status(guess(w.d, 1, pts[1]!))).toBe(200); // slot 0 counts as resolved
  });

  it('a trial player meets a promoted cue: pre-filled from Fresh, day completes, streak counts', async () => {
    const w = world();
    const cues = palette();
    cues[4] = { ...cues[4]!, source: 'community', authorId: BOB, authorName: 'bob' };
    await seed(w.kv, 1, cues);
    const trial = { x: 0.05, y: 0.2 };
    const trialMatch = matchPct(deltaE(trial, cues[4]!.pt));
    await storeGuess(w.kv, cues[4]!.id, ALICE, trial, trialMatch, EPOCH - 5 * HOUR); // the Fresh round, before day 1
    const before = await getToday(w.d);
    expect(before.results[4]).toEqual({ cueId: cues[4]!.id, guess: trial, target: cues[4]!.pt, match: trialMatch, percentile: null, via: 'fresh' });
    let last;
    const matches: number[] = [];
    for (const k of [0, 1, 2, 3]) {
      last = await guess(w.d, k, pts[k]!);
      matches.push(last.result.match);
    }
    expect(last!.total).toBe(matches.reduce((s, v) => s + v, 0) + trialMatch);
    expect(last!.total!).toBeLessThanOrEqual(500);
    expect(last!.streak).toBe(1);
    expect((await getCue(w.kv, cues[4]!.id))!.plays).toBe(1); // no second dot
    expect((await getToday(w.d)).dots).toBe(4);
  });

  it('archive completion stores the total but never touches the leaderboard or the streak', async () => {
    const w = world(2);
    await seed(w.kv, 1, palette());
    await seed(w.kv, 2, palette(5));
    let last;
    for (let k = 0; k < 5; k++) last = await guess(w.d, k, pts[k]!, 1);
    expect(last!.total).not.toBeNull();
    expect(last!.streak).toBe(0);
    expect(await w.kv.zCard(keys.board(1))).toBe(0);
    expect(await w.kv.zCard(keys.streak(ALICE))).toBe(0);
    expect((await getToday(w.d, 1)).total).toBe(last!.total);
  });

  it('a late (archive) dot is scored for the player only and stays out of every crowd stat', async () => {
    const w = world(2);
    const day1 = palette();
    await seed(w.kv, 1, day1);
    await seed(w.kv, 2, palette(5));
    const bobDot = { x: 0.28, y: 0.05 };
    await storeGuess(w.kv, day1[0]!.id, BOB, bobDot, 90, EPOCH + HOUR); // placed on day 1 itself
    const before = (await getCue(w.kv, day1[0]!.id))!;
    const r = await guess(w.d, 0, pts[0]!, 1);
    expect(r.result).toMatchObject({ cueId: day1[0]!.id, guess: pts[0], target: day1[0]!.pt, match: matchPct(deltaE(pts[0]!, day1[0]!.pt)), via: 'play' });
    // The (public) crowd comes back, without the late dot.
    expect(r.crowd.n).toBe(1);
    expect(r.crowd.points).toEqual([bobDot]);
    const after = (await getCue(w.kv, day1[0]!.id))!;
    expect([after.plays, after.sumMatch, after.sx, after.sy, after.sumY]).toEqual([before.plays, before.sumMatch, before.sx, before.sy, before.sumY]);
    expect((await crowdSnapshot(w.kv, day1[0]!.id)).snap.bins.reduce((s, v) => s + v, 0)).toBe(1);
    expect(await w.kv.hGet(keys.guesses(day1[0]!.id), ALICE)).toBeUndefined();
    expect(await w.kv.hGet(keys.lateGuesses(day1[0]!.id), ALICE)).toMatch(/^0\.3000,0\.2000,/);
    expect(await w.kv.get(keys.dayDots(1))).toBeUndefined();
    expect(await w.kv.hLen(keys.dayPlayers(1))).toBe(0);
    expect(w.realtime.sent).toEqual([]);
    const t = await getToday(w.as(), 1);
    expect([t.players, t.dots]).toEqual([0, 0]);
  });

  it('a replayed archive guess returns the stored result', async () => {
    const w = world(2);
    const day1 = palette();
    await seed(w.kv, 1, day1);
    await seed(w.kv, 2, palette(5));
    const first = await guess(w.d, 0, pts[0]!, 1);
    const again = await guess(w.d, 0, { x: 0.9, y: 0.9 }, 1);
    expect(again.result).toEqual(first.result);
    expect(await w.kv.hGet(keys.lateGuesses(day1[0]!.id), ALICE)).toMatch(/^0\.3000,0\.2000,/);
    // Progress lost: the late dot still resolves the slot.
    await w.kv.del(keys.progress(1, ALICE));
    expect((await getToday(w.d, 1)).results[0]).toMatchObject({ guess: pts[0], match: first.result.match, via: 'play' });
    expect(await status(guess(w.d, 1, pts[1]!, 1))).toBe(200);
  });

  it('players are distinct users with a dot today; dots count every new guess', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    await guess(w.as(BOB), 0, pts[0]!);
    await guess(w.as(BOB), 1, pts[1]!);
    await guess(w.d, 0, pts[0]!);
    await guess(w.d, 0, pts[2]!); // replay
    const t = await getToday(w.as());
    expect(t.players).toBe(2);
    expect(t.dots).toBe(3);
    const c = await getCard(w.as());
    expect([c.players, c.dots]).toEqual([2, 3]);
  });

  it('day percentile ranks the total against other finishers on the board', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    const totals: number[] = [];
    const finish = async (d: Deps, shift: number) => {
      let last;
      for (let k = 0; k < 5; k++) last = await guess(d, k, { x: (pts[k]!.x + shift) % 1, y: pts[k]!.y });
      return last!;
    };
    totals.push((await finish(w.as('t2_b'), 0.02)).total!);
    totals.push((await finish(w.as('t2_c'), 0.3)).total!);
    expect((await finish(w.as('t2_d'), 0.6)).percentile).toBeNull(); // only 2 others
    totals.push((await w.kv.zScore(keys.board(1), 't2_d'))!);
    const mine = await finish(w.d, 0.01);
    expect(mine.percentile).toBe(percentile(mine.total!, totals));
    expect((await getToday(w.d)).percentile).toBe(mine.percentile);
  });

  it('getToday completes a day whose five slots are all pre-filled, exactly once', async () => {
    const w = world();
    const cues = palette();
    cues[0] = { ...cues[0]!, source: 'community', authorId: ALICE, authorName: 'alice' }; // no plays → 70
    await seed(w.kv, 1, cues);
    const trial: number[] = [];
    for (let k = 1; k < 5; k++) {
      const m = matchPct(deltaE(pts[k]!, cues[k]!.pt));
      trial.push(m);
      await storeGuess(w.kv, cues[k]!.id, ALICE, pts[k]!, m, EPOCH - 2 * HOUR); // Fresh round
    }
    const rec = recording(w.kv);
    const d: Deps = { ...w.d, kv: rec.kv };
    const total = 70 + trial.reduce((s, v) => s + v, 0);

    const t = await getToday(d);
    expect(t.results.map((r) => r!.via)).toEqual(['author', 'fresh', 'fresh', 'fresh', 'fresh']);
    expect(t.total).toBe(total);
    expect(t.streak).toBe(1);
    expect(await w.kv.zScore(keys.board(1), ALICE)).toBe(total);
    expect(rec.writes.filter((x) => x.startsWith('zAdd '))).toEqual([`zAdd ${keys.board(1)}`, `zAdd ${keys.streak(ALICE)}`]);
    expect(rec.writes.filter((x) => x.startsWith('set '))).toEqual([`set ${keys.progress(1, ALICE)}`]);
    const saved = await w.kv.get(keys.progress(1, ALICE));

    rec.writes.length = 0;
    expect(await getToday(d)).toEqual(t);
    expect(rec.writes).toEqual([]);
    expect(await w.kv.get(keys.progress(1, ALICE))).toBe(saved);
    expect(await w.kv.zCard(keys.board(1))).toBe(1);
    expect(await w.kv.zCard(keys.streak(ALICE))).toBe(1);
  });

  it('logged-out reads write nothing', async () => {
    const w = world(2);
    const day1 = palette();
    await seed(w.kv, 1, day1);
    await seed(w.kv, 2, palette(5));
    await storeGuess(w.kv, day1[0]!.id, BOB, { x: 0.3, y: 0.1 }, 80, EPOCH + HOUR);
    const rec = recording(w.kv);
    const anon: Deps = { ...w.as(), kv: rec.kv };
    await getToday(anon);
    await getToday(anon, 1);
    await getCard(anon);
    await getCrowd(anon, day1[0]!.id);
    expect(rec.writes).toEqual([]);
  });

  it('players count only users who placed a real dot that day', async () => {
    const w = world();
    const cues = palette();
    await seed(w.kv, 1, cues);
    for (let k = 0; k < 5; k++) await storeGuess(w.kv, cues[k]!.id, ALICE, pts[k]!, 50, EPOCH - HOUR); // all pre-filled
    expect((await getToday(w.d)).total).toBe(250);
    expect((await getToday(w.as())).players).toBe(0);
    await guess(w.as(BOB), 0, pts[0]!);
    const t = await getToday(w.as());
    expect([t.players, t.dots]).toEqual([1, 1]);
  });

  it('recovers a stored guess whose progress write was lost', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    const first = await guess(w.d, 0, pts[0]!);
    await w.kv.del(keys.progress(1, ALICE));
    const t = await getToday(w.d);
    expect(t.results[0]).toMatchObject({ guess: first.result.guess, match: first.result.match, via: 'play' });
    expect(await status(guess(w.d, 1, pts[1]!))).toBe(200);
  });
});

describe('getCard', () => {
  it('before play: mine is null and no target or crowd position of today is in the payload', async () => {
    const w = world();
    const cues = palette();
    await seed(w.kv, 1, cues);
    const bobDot = { x: 0.4321, y: 0.1234 };
    await guess(w.as(BOB), 0, bobDot);
    for (const d of [w.d, w.as()]) {
      const card = await getCard(d);
      expect(card.mine).toBeNull();
      expect(card.yesterday).toBeNull();
      expect(card.day).toBe(1);
      expect(card.label).toBe('Monday, Dec 7');
      const json = JSON.stringify(card).toLowerCase();
      for (const c of cues) {
        expect(json).not.toContain(c.hex.toLowerCase());
        expect(json).not.toContain(fieldHex(c.pt));
        expect(json).not.toContain(String(c.pt.x));
        expect(json).not.toContain(String(c.pt.y));
      }
      expect(json).not.toContain('0.4321');
      expect(json).not.toContain(fieldHex(bobDot));
    }
  });

  it('mid-day: still no strip', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    await guess(w.d, 0, pts[0]!);
    expect((await getCard(w.d)).mine).toBeNull();
  });

  it('after finishing: a strip of your five dot colours and the total', async () => {
    const w = world();
    await seed(w.kv, 1, palette());
    let last;
    for (let k = 0; k < 5; k++) last = await guess(w.d, k, pts[k]!);
    const card = await getCard(w.d);
    expect(card.mine).toEqual({ strip: pts.map((p) => fieldHex(p)), total: last!.total });
    expect(card.streak).toBe(1);
  });

  it('yesterday cues (text + target hex) appear only if day n−1 exists', async () => {
    const w = world(2);
    const day1 = palette();
    await seed(w.kv, 1, day1);
    await seed(w.kv, 2, palette(5));
    const card = await getCard(w.d);
    expect(card.day).toBe(2);
    expect(card.yesterday).toEqual({ cues: day1.map((c) => ({ text: c.text, hex: fieldHex(c.pt) })) });
    w.clock.now += DAY; // day 3 posted, day 2 exists
    await seed(w.kv, 3, palette(10));
    expect((await getCard(w.d)).yesterday!.cues).toHaveLength(5);
    w.clock.now += DAY; // day 4 posted, day 3 exists — but drop day 3 to simulate a missed post
    await seed(w.kv, 4, palette(15));
    await w.kv.del(keys.day(3));
    expect((await getCard(w.d)).yesterday).toBeNull();
  });
});

describe('today and its post, on a day and on an earlier day', () => {
  it("today's post links to itself once posted; an earlier day links to today's post", async () => {
    const w = world(2);
    await seed(w.kv, 1, palette());
    await seed(w.kv, 2, palette(5));
    for (const d of [w.d, w.as()]) {
      expect(await getToday(d)).toMatchObject({ day: 2, today: 2, todayPostUrl: null });
      expect(await getCard(d)).toMatchObject({ day: 2, today: 2, todayPostUrl: null });
    }
    await putDay(w.kv, 2, { n: 2, cueIds: palette(5).map((c) => c.id), createdAt: EPOCH + DAY, postId: 't3_abc12' });
    const url = 'https://www.reddit.com/r/stipple_test/comments/abc12/';
    for (const d of [w.d, w.as()]) {
      expect(await getToday(d)).toMatchObject({ day: 2, today: 2, todayPostUrl: url });
      expect(await getToday(d, 1)).toMatchObject({ day: 1, today: 2, todayPostUrl: url });
      expect(await getCard(d, 1)).toMatchObject({ day: 1, today: 2, todayPostUrl: url });
    }
  });

  it('an earlier day whose today has no record yet has no link', async () => {
    const w = world(2);
    await seed(w.kv, 1, palette());
    expect(await getToday(w.d, 1)).toMatchObject({ day: 1, today: 2, todayPostUrl: null });
    expect(await getCard(w.d, 1)).toMatchObject({ day: 1, today: 2, todayPostUrl: null });
  });
});

describe('getCrowd', () => {
  it("today's crowd stays hidden until you have placed your own dot", async () => {
    const w = world();
    const cues = palette();
    await seed(w.kv, 1, cues);
    const bobDot = { x: 0.28, y: 0.05 };
    await guess(w.as(BOB), 0, bobDot);
    expect(await status(getCrowd(w.as(), cues[0]!.id))).toBe(401);
    expect(await status(getCrowd(w.d, cues[0]!.id))).toBe(403);
    await guess(w.d, 0, pts[0]!);
    const mine = await getCrowd(w.d, cues[0]!.id);
    expect(mine.n).toBe(1);
    expect(mine.points).toEqual([bobDot]);
    const bobs = await getCrowd(w.as(BOB), cues[0]!.id);
    expect(bobs.points).toEqual([pts[0]]);
  });

  it('past featured cues are public (Atlas); pending cues need your dot; unknown → 404', async () => {
    const w = world(2);
    const day1 = palette();
    await seed(w.kv, 1, day1);
    await seed(w.kv, 2, palette(5));
    await storeGuess(w.kv, day1[0]!.id, BOB, { x: 0.3, y: 0.1 }, 80, EPOCH + HOUR);
    const snap = await getCrowd(w.as(), day1[0]!.id);
    expect(snap.n).toBe(1);
    const pending = fromBank(bank[30]!, { id: 'pend', status: 'pending', source: 'community', authorId: BOB });
    await putCue(w.kv, pending);
    expect(await status(getCrowd(w.d, 'pend'))).toBe(403);
    expect(await status(getCrowd(w.as(BOB), 'pend'))).toBe(200); // the author
    expect(await status(getCrowd(w.d, 'nope'))).toBe(404);
  });

  it('fails closed: a cue with no past day needs your own dot', async () => {
    const w = world(2);
    await seed(w.kv, 1, palette());
    await seed(w.kv, 2, palette(5));
    const loose = fromBank(bank[31]!, { id: 'loose' }); // featured, no day, in no record
    await putCue(w.kv, loose);
    await storeGuess(w.kv, 'loose', BOB, { x: 0.5, y: 0.5 }, 40, EPOCH);
    expect(await status(getCrowd(w.as(), 'loose'))).toBe(401);
    expect(await status(getCrowd(w.d, 'loose'))).toBe(403);
    expect(await status(getCrowd(w.as(BOB), 'loose'))).toBe(200); // has a dot
    // A past cue reused on today's palette without its day updated is still closed.
    const reused = fromBank(bank[32]!, { id: 'reused', day: 1 });
    await putCue(w.kv, reused);
    const today = palette(5);
    today[4] = reused;
    await putDay(w.kv, 2, { n: 2, cueIds: today.map((c) => c.id), createdAt: EPOCH + DAY });
    expect(await status(getCrowd(w.as(), 'reused'))).toBe(401);
    expect(await status(getCrowd(w.d, 'reused'))).toBe(403);
  });
});

describe('crowd view', () => {
  it('strideSample caps deterministically', () => {
    const xs = Array.from({ length: 1999 }, (_, i) => i);
    const s = strideSample(xs, SPLIT_CAP);
    expect(s.length).toBeLessThanOrEqual(SPLIT_CAP);
    expect(s.length).toBeGreaterThan(SPLIT_CAP / 2);
    expect(s[0]).toBe(0);
    expect(strideSample(xs, SPLIT_CAP)).toEqual(s);
    expect(strideSample([1, 2, 3], SPLIT_CAP)).toEqual([1, 2, 3]);
  });

  it('a big two-camp crowd is split, with detectSplit fed at most 600 points', async () => {
    const kv = new MemoryKv();
    await putCue(kv, fromBank(bank[0]!, { id: 'big' }));
    for (let i = 0; i < 1300; i++) {
      const cx = i % 2 === 0 ? 0.3 : 0.75;
      const p = { x: cx + ((i % 13) - 6) * 0.002, y: 0.5 + ((i % 7) - 3) * 0.004 };
      await storeGuess(kv, 'big', `u${i}`, p, 50, i);
    }
    vi.mocked(detectSplit).mockClear();
    const { snap } = await crowdSnapshot(kv, 'big');
    expect(snap.n).toBe(1300);
    expect(snap.points).toHaveLength(1300);
    expect(snap.split).not.toBeNull();
    expect(snap.split!.shares[0]).toBeCloseTo(0.5, 1);
    expect(vi.mocked(detectSplit)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(detectSplit).mock.calls[0]![0].length).toBeLessThanOrEqual(SPLIT_CAP);
  });
});
