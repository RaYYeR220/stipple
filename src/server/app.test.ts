import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CrowdSnapshot, GuessResponse, TodayResponse } from '../shared/types';
import { createApp } from './app';
import { onInstall } from './jobs/daily';
import type { Deps, TelemetryPort } from './ports';
import { FakeRealtime, FakeReddit, MemoryKv, fakeCtx } from './store/memory';
import { getCue, getDay } from './store/repo';

const HOUR = 3_600_000;
const MON = Date.UTC(2026, 11, 7);
const ALICE = 't2_alice';
const BOB = 't2_bob';

type Opts = { telemetry?: TelemetryPort; kv?: MemoryKv };

function world(o: Opts = {}) {
  const kv = o.kv ?? new MemoryKv();
  const reddit = new FakeReddit();
  const realtime = new FakeRealtime();
  const clock = { now: MON + HOUR };
  const who: { uid?: string } = { uid: ALICE };
  const deps: Deps = {
    kv,
    reddit,
    realtime,
    now: () => clock.now,
    ctx: () => fakeCtx(who.uid ? { userId: who.uid, username: who.uid.replace('t2_', '') } : {}),
  };
  if (o.telemetry) deps.telemetry = o.telemetry;
  const app = createApp(deps);
  const as = (uid?: string) => {
    if (uid === undefined) delete who.uid;
    else who.uid = uid;
  };
  const get = (path: string) => app.request(path);
  const post = (path: string, body?: unknown) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
  return { kv, reddit, realtime, clock, deps, app, as, get, post };
}

async function seeded(o: Opts = {}) {
  const w = world(o);
  await onInstall(w.deps);
  return w;
}

/** Day n's targets, slot order. */
async function targets(kv: MemoryKv, n = 1) {
  const day = await getDay(kv, n);
  return Promise.all(day!.cueIds.map(async (id) => (await getCue(kv, id))!));
}

async function playDay(w: Awaited<ReturnType<typeof seeded>>) {
  const cues = await targets(w.kv);
  let last: GuessResponse | undefined;
  for (const [slot, c] of cues.entries()) {
    const res = await w.post('/api/guess', { day: 1, slot, x: c.pt.x, y: c.pt.y });
    expect(res.status).toBe(200);
    last = (await res.json()) as GuessResponse;
  }
  return last!;
}

const errorOf = async (res: Response) => ((await res.json()) as { error: unknown }).error;

afterEach(() => vi.restoreAllMocks());

describe('core routes', () => {
  it('POST /api/guess with a bad body → 400 {error}', async () => {
    const w = await seeded();
    for (const body of [
      { day: 1, slot: 'zero', x: 0.5, y: 0.5 },
      { day: 1, slot: 0, x: 0.5 },
      { day: 1, slot: 0, x: 0.5, y: 0.5, extra: true },
      [1, 0, 0.5, 0.5],
      '{not json',
      'null',
    ]) {
      const res = await w.post('/api/guess', body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(typeof (await errorOf(res))).toBe('string');
    }
    expect((await w.post('/api/guess')).status).toBe(400);
  });

  it('an out-of-order slot → 409', async () => {
    const w = await seeded();
    const res = await w.post('/api/guess', { day: 1, slot: 2, x: 0.5, y: 0.5 });
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toMatch(/slot 0/);
  });

  it('GET /api/today returns the TodayResponse shape', async () => {
    const w = await seeded();
    const res = await w.get('/api/today');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/application\/json/);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const t = (await res.json()) as TodayResponse;
    expect(Object.keys(t).sort()).toEqual(
      ['cues', 'day', 'dots', 'isMod', 'label', 'loggedIn', 'percentile', 'players', 'results', 'streak', 'today', 'todayPostUrl', 'total', 'username'].sort(),
    );
    expect(t.day).toBe(1);
    expect(t.label).toBe('Monday, Dec 7');
    expect(t.cues).toHaveLength(5);
    for (const c of t.cues) {
      expect(Object.keys(c).sort()).toEqual(['id', 'source', 'text', 'tier']);
      expect(c).not.toHaveProperty('pt');
      expect(c).not.toHaveProperty('hex');
    }
    expect(t.results).toEqual([null, null, null, null, null]);
    expect(t).toMatchObject({ total: null, percentile: null, streak: 0, players: 0, dots: 0, loggedIn: true, isMod: false, username: 'alice' });
    expect(t).toMatchObject({ today: 1, todayPostUrl: 'https://www.reddit.com/r/stipple_test/comments/post1/' });

    w.as(undefined);
    const anon = (await (await w.get('/api/today')).json()) as TodayResponse;
    expect(anon.loggedIn).toBe(false);
    expect(anon).not.toHaveProperty('username');
  });

  it('POST /internal/scheduler/daily twice → one post', async () => {
    const w = world();
    const a = await w.post('/internal/scheduler/daily', { name: 'daily', data: {} });
    const b = await w.post('/internal/scheduler/daily', { name: 'daily', data: {} });
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(await a.json()).toEqual({ day: 1, created: true });
    expect(await b.json()).toEqual({ day: 1, created: false });
    expect(w.reddit.posts).toHaveLength(1);
    expect(w.reddit.stickies).toHaveLength(1);
  });
});

describe('play routes', () => {
  it('guess: 200 GuessResponse, 401 logged out, ping sent', async () => {
    const w = await seeded();
    const [c0] = await targets(w.kv);
    const res = await w.post('/api/guess', { day: 1, slot: 0, x: c0!.pt.x, y: c0!.pt.y });
    expect(res.status).toBe(200);
    const g = (await res.json()) as GuessResponse;
    expect(Object.keys(g).sort()).toEqual(['crowd', 'percentile', 'result', 'streak', 'total']);
    expect(g.result).toMatchObject({ cueId: c0!.id, via: 'play', match: 100 });
    expect(w.realtime.sent).toEqual([{ channel: 'day_1', msg: { cueId: c0!.id, day: 1, dots: 1 } }]);

    w.as(undefined);
    const anon = await w.post('/api/guess', { day: 1, slot: 0, x: 0.5, y: 0.5 });
    expect(anon.status).toBe(401);
  });

  it('today: ?day must be a positive integer; a missing day is 404', async () => {
    const w = await seeded();
    expect((await w.get('/api/today?day=1')).status).toBe(200);
    expect((await w.get('/api/today?day=abc')).status).toBe(400);
    expect((await w.get('/api/today?day=1.5')).status).toBe(400);
    expect((await w.get('/api/today?day=0')).status).toBe(400);
    expect((await w.get('/api/today?day=99')).status).toBe(404);
  });

  it('today before any palette → 404 {error}', async () => {
    const w = world();
    const res = await w.get('/api/today');
    expect(res.status).toBe(404);
    expect(await errorOf(res)).toBe('no palette yet');
  });

  it('card: 200 CardResponse shape, logged out too', async () => {
    const w = await seeded();
    const res = await w.get('/api/card');
    expect(res.status).toBe(200);
    expect(Object.keys(await res.json()).sort()).toEqual(['day', 'dots', 'label', 'mine', 'players', 'streak', 'today', 'todayPostUrl', 'yesterday']);
    w.as(undefined);
    expect((await w.get('/api/card')).status).toBe(200);
    expect((await w.get('/api/card?day=x')).status).toBe(400);
  });

  it('crowd: 401 logged out, 403 before the dot, 200 snapshot after', async () => {
    const w = await seeded();
    const [c0] = await targets(w.kv);
    expect((await w.get(`/api/crowd/${c0!.id}`)).status).toBe(403);
    await w.post('/api/guess', { day: 1, slot: 0, x: 0.1, y: 0.5 });
    const res = await w.get(`/api/crowd/${c0!.id}`);
    expect(res.status).toBe(200);
    const snap = (await res.json()) as CrowdSnapshot;
    expect(Object.keys(snap).sort()).toEqual(['bins', 'mean', 'n', 'points', 'split']);
    w.as(undefined);
    expect((await w.get(`/api/crowd/${c0!.id}`)).status).toBe(401);
    expect((await w.get(`/api/crowd/${'x'.repeat(101)}`)).status).toBe(400);
  });
});

describe('give routes', () => {
  it('deal then cue: 200 shapes, 401 logged out, 400 bad body; deal is POST-only', async () => {
    const w = await seeded();
    expect((await w.get('/api/deal')).status).toBe(404);
    expect((await w.post('/api/deal', { n: 1 })).status).toBe(400);
    const res = await w.post('/api/deal');
    expect(res.status).toBe(200);
    const d = (await res.json()) as { options: { token: string }[]; cuesLeft: number };
    expect(d.options).toHaveLength(3);
    expect(d.cuesLeft).toBe(3);

    expect((await w.post('/api/cue', { token: 5, text: 'ember' })).status).toBe(400);
    expect((await w.post('/api/cue', { token: d.options[0]!.token })).status).toBe(400);
    const ok = await w.post('/api/cue', { token: d.options[0]!.token, text: 'ember' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ ok: true });

    w.as(undefined);
    expect((await w.post('/api/deal')).status).toBe(401);
    expect((await w.post('/api/cue', { token: 'abc', text: 'ember' })).status).toBe(401);
  });
});

describe('fresh routes', () => {
  it('fresh, fresh/guess, flag: 200 shapes, 401, 400', async () => {
    const w = await seeded();
    const empty = await w.get('/api/fresh');
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual({ cue: null, remaining: 0 });

    w.as(BOB);
    const d = (await (await w.post('/api/deal')).json()) as { options: { token: string }[] };
    const made = (await (await w.post('/api/cue', { token: d.options[0]!.token, text: 'ember' })).json()) as { cueId: string };

    w.as(ALICE);
    const fresh = (await (await w.get('/api/fresh')).json()) as { cue: { id: string } | null };
    expect(fresh.cue?.id).toBe(made.cueId);
    expect((await w.post('/api/fresh/guess', { cueId: made.cueId, x: 'a', y: 0.5 })).status).toBe(400);
    const g = await w.post('/api/fresh/guess', { cueId: made.cueId, x: 0.5, y: 0.5 });
    expect(g.status).toBe(200);
    expect((await g.json()) as GuessResponse).toMatchObject({ total: null, result: { via: 'fresh' } });

    expect((await w.post('/api/flag', { cueId: 7 })).status).toBe(400);
    const f = await w.post('/api/flag', { cueId: made.cueId });
    expect(f.status).toBe(200);
    expect(await f.json()).toEqual({ flags: 1, flagged: false });

    w.as(undefined);
    expect((await w.get('/api/fresh')).status).toBe(401);
    expect((await w.post('/api/fresh/guess', { cueId: made.cueId, x: 0.5, y: 0.5 })).status).toBe(401);
    expect((await w.post('/api/flag', { cueId: made.cueId })).status).toBe(401);
  });
});

describe('archive routes', () => {
  it('atlas and board: 200 arrays, 400 bad query', async () => {
    const w = await seeded();
    const atlas = await w.get('/api/atlas');
    expect(atlas.status).toBe(200);
    expect(await atlas.json()).toEqual([]);

    await playDay(w);
    const board = await w.get('/api/board?kind=day');
    expect(board.status).toBe(200);
    expect(await board.json()).toEqual([{ rank: 1, name: 'alice', value: 500, you: true }]);
    expect((await w.get('/api/board')).status).toBe(200);
    expect((await w.get('/api/board?kind=givers')).status).toBe(200);
    expect((await w.get('/api/board?kind=day&day=1')).status).toBe(200);
    expect((await w.get('/api/board?kind=nope')).status).toBe(400);
    expect((await w.get('/api/board?kind=day&day=x')).status).toBe(400);
  });
});

describe('share, flair, subscribe', () => {
  it('share: POST-only; 400 unfinished or bad body; 200 after the day; 401', async () => {
    const w = await seeded();
    expect((await w.get('/api/share')).status).toBe(404);
    expect((await w.post('/api/share', { day: '1' })).status).toBe(400);
    expect((await w.post('/api/share', { day: 1 })).status).toBe(400);
    const done = await playDay(w);
    expect(done.total).toBe(500);
    const res = await w.post('/api/share', { day: 1 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(w.reddit.replies).toEqual([{ commentId: 't1_c1', text: expect.stringContaining('Stipple #1 · 500/500') }]);
    expect((await w.post('/api/share', { day: 1 })).status).toBe(409);
    w.as(undefined);
    expect((await w.post('/api/share', { day: 1 })).status).toBe(401);
  });

  it('flair: 200 {on}, 400 non-boolean, 401', async () => {
    const w = await seeded();
    expect((await w.post('/api/flair', { on: 'yes' })).status).toBe(400);
    const res = await w.post('/api/flair', { on: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ on: true });
    expect(w.reddit.flairs).toEqual([{ username: 'alice', text: '🔥 0' }]);
    w.as(undefined);
    expect((await w.post('/api/flair', { on: true })).status).toBe(401);
  });

  it('subscribe: POST-only, never implicit; 200, 400 with a body, 401', async () => {
    const w = await seeded();
    await w.get('/api/today');
    await playDay(w);
    expect(w.reddit.subscribes).toBe(0);
    expect((await w.get('/api/subscribe')).status).toBe(404);
    expect((await w.post('/api/subscribe', { now: true })).status).toBe(400);
    const res = await w.post('/api/subscribe');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect((await w.post('/api/subscribe', {})).status).toBe(200);
    expect(w.reddit.subscribes).toBe(2);
    w.as(undefined);
    expect((await w.post('/api/subscribe')).status).toBe(401);
  });
});

describe('mod routes', () => {
  it('queue/action/house: 403 non-mod, 401 logged out, 400 bad body, 200 for a mod', async () => {
    const w = await seeded();
    expect((await w.get('/api/mod/queue')).status).toBe(403);
    w.reddit.moderators.add('alice');
    const q = await w.get('/api/mod/queue');
    expect(q.status).toBe(200);
    expect(await q.json()).toEqual({ pending: [], flagged: [] });

    expect((await w.post('/api/mod/action', { id: 'x' })).status).toBe(400);
    expect((await w.post('/api/mod/action', { id: 'x', action: 'nuke' })).status).toBe(400);
    expect((await w.post('/api/mod/action', { id: 'nope', action: 'remove' })).status).toBe(404);

    expect((await w.post('/api/mod/house', { hex: '#3a6ea5', text: 'harbor', tier: '1' })).status).toBe(400);
    const h = await w.post('/api/mod/house', { hex: '#3a6ea5', text: 'harbor', tier: 1 });
    expect(h.status).toBe(200);
    expect(Object.keys(await h.json()).sort()).toEqual(['hex', 'id']);

    w.as(undefined);
    expect((await w.get('/api/mod/queue')).status).toBe(401);
    expect((await w.post('/api/mod/action', { id: 'x', action: 'remove' })).status).toBe(401);
    expect((await w.post('/api/mod/house', { hex: '#3a6ea5', text: 'harbor', tier: 1 })).status).toBe(401);
  });
});

describe('internal endpoints', () => {
  it('on-app-install posts day 1 once', async () => {
    const w = world();
    const a = await w.post('/internal/triggers/on-app-install', { type: 'AppInstall' });
    expect(a.status).toBe(200);
    await w.post('/internal/triggers/on-app-install', { type: 'AppInstall' });
    expect(w.reddit.posts).toHaveLength(1);
  });

  it('on-post-delete clears the day post so post-now reposts it', async () => {
    const w = await seeded();
    const again = await w.post('/internal/menu/post-now', { location: 'subreddit', targetId: 't5_x' });
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ showToast: 'Stipple #1 is already posted.', navigateTo: 'https://www.reddit.com/r/stipple_test/comments/post1/' });
    expect(w.reddit.posts).toHaveLength(1);

    expect((await w.post('/internal/triggers/on-post-delete', { postId: 7 })).status).toBe(400);
    const other = await w.post('/internal/triggers/on-post-delete', { postId: 't3_someoneelse', type: 'PostDelete' });
    expect(other.status).toBe(200);
    expect((await getDay(w.kv, 1))?.postId).toBe('t3_post1');

    const del = await w.post('/internal/triggers/on-post-delete', { postId: 't3_post1', type: 'PostDelete' });
    expect(del.status).toBe(200);
    const rec = await getDay(w.kv, 1);
    expect(rec?.postId).toBeUndefined();
    expect(rec?.commentId).toBeUndefined();
    expect(rec?.cueIds).toHaveLength(5);

    const now = await w.post('/internal/menu/post-now', { location: 'subreddit', targetId: 't5_x' });
    expect(now.status).toBe(200);
    expect(await now.json()).toEqual({ showToast: { text: 'Posted Stipple #1.', appearance: 'success' }, navigateTo: 'https://www.reddit.com/r/stipple_test/comments/post2/' });
    expect(w.reddit.posts).toHaveLength(2);
    expect(w.reddit.stickies).toHaveLength(2);
    expect((await getDay(w.kv, 1))?.commentId).toBe('t1_c2');
  });

  it('on-post-delete accepts a bare post id (no t3_ prefix)', async () => {
    const w = await seeded();
    expect((await w.post('/internal/triggers/on-post-delete', { postId: '' })).status).toBe(400);
    const del = await w.post('/internal/triggers/on-post-delete', { postId: 'post1', type: 'PostDelete' });
    expect(del.status).toBe(200);
    expect(await del.json()).toEqual({ day: 1 });
    expect((await getDay(w.kv, 1))?.postId).toBeUndefined();
  });

  it('post-now failure → 200 with an error toast, logged', async () => {
    const w = world();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(w.reddit, 'submitDailyPost').mockRejectedValue(new Error('reddit down'));
    const res = await w.post('/internal/menu/post-now', { location: 'subreddit', targetId: 't5_x' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ showToast: "Couldn't post today's palette. Check the app logs." });
    expect(log).toHaveBeenCalled();
  });
});

describe('errors', () => {
  it('unknown route → 404 {error}', async () => {
    const w = await seeded();
    const res = await w.get('/api/nope');
    expect(res.status).toBe(404);
    expect(await errorOf(res)).toBe('not found');
  });

  it('an unexpected failure → 500 {error: internal}, logged', async () => {
    const kv = new MemoryKv();
    const w = world({ kv });
    await onInstall(w.deps);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(kv, 'hGetAll').mockRejectedValue(new Error('redis down'));
    const res = await w.get('/api/today');
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'internal' });
    expect(log).toHaveBeenCalled();
  });

  it('an oversized body → 413', async () => {
    const w = await seeded();
    const res = await w.post('/api/cue', { token: 'x', text: 'y'.repeat(20_000) });
    expect(res.status).toBe(413);
  });
});

describe('journeys telemetry', () => {
  it('each placed palette dot reaches the port; the last carries the total', async () => {
    const seen: Parameters<TelemetryPort['dotPlaced']>[0][] = [];
    const w = await seeded({ telemetry: { dotPlaced: async (e) => void seen.push(e) } });
    await playDay(w);
    expect(seen.map((e) => e.slot)).toEqual([0, 1, 2, 3, 4]);
    expect(seen.slice(0, 4).every((e) => e.total === null && e.day === 1 && e.uid === ALICE)).toBe(true);
    expect(seen[4]!.total).toBe(500);
    // A replayed slot is not a new dot.
    const [c0] = await targets(w.kv);
    await w.post('/api/guess', { day: 1, slot: 0, x: c0!.pt.x, y: c0!.pt.y });
    expect(seen).toHaveLength(5);
  });

  it('a failing telemetry port never fails the guess', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const w = await seeded({ telemetry: { dotPlaced: () => Promise.reject(new Error('denied')) } });
    const [c0] = await targets(w.kv);
    const res = await w.post('/api/guess', { day: 1, slot: 0, x: c0!.pt.x, y: c0!.pt.y });
    expect(res.status).toBe(200);
  });
});
