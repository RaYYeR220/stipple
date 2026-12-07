/**
 * Local dev server: the real HTTP app on in-memory fakes. No Devvit, no Reddit, nothing persisted.
 *
 *   npm run dev:local    vite on :5173 (proxies /api and /__dev here) + this server on :8787
 *
 * The user comes from the `x-dev-user` header (`t2_name`, or just `name`), or `?user=` for a
 * browser tab; neither means logged out. `t2_dev` is a moderator.
 *
 *   POST /__dev/advance-day   move the fake clock +24 h and run the daily job
 *   GET  /__dev/state         what the fake Reddit and realtime have received
 *
 * Never imported by the Devvit bundle.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { serve } from '@hono/node-server';
import type { MiddlewareHandler } from 'hono';
import { createApp } from '../src/server/app';
import { HttpError } from '../src/server/game/errors';
import { onInstall, runDaily } from '../src/server/jobs/daily';
import type { Ctx, Deps } from '../src/server/ports';
import { FakeRealtime, FakeReddit, MemoryKv } from '../src/server/store/memory';

const PORT = 8787;
const DAY_MS = 86_400_000;
const SUBREDDIT = 'stipple_dev';

type DevUser = { userId: string; username: string };

let offset = 0;
const now = () => Date.now() + offset;
const current = new AsyncLocalStorage<DevUser | undefined>();

const kv = new MemoryKv(now);
const reddit = new FakeReddit();
reddit.moderators.add('dev');
const realtime = new FakeRealtime();

const deps: Deps = {
  kv,
  reddit,
  realtime,
  now,
  ctx: (): Ctx => {
    const u = current.getStore();
    return u ? { subredditName: SUBREDDIT, ...u } : { subredditName: SUBREDDIT };
  },
};

function parseUser(raw: string | undefined): DevUser | undefined {
  const v = raw?.trim();
  if (!v) return undefined;
  const name = v.replace(/^t2_/, '');
  if (!/^[A-Za-z0-9_-]{1,20}$/.test(name)) throw new HttpError(400, 'x-dev-user must look like t2_name');
  return { userId: `t2_${name}`, username: name };
}

const asUser: MiddlewareHandler = async (c, next) => {
  const user = parseUser(c.req.header('x-dev-user') ?? c.req.query('user'));
  await current.run(user, () => next());
};

const app = createApp(deps, { middleware: [asUser] });

app.post('/__dev/advance-day', async (c) => {
  offset += DAY_MS;
  const res = await runDaily(deps);
  console.log(`[dev] clock now ${new Date(now()).toISOString()}, day ${res.day} (${res.created ? 'posted' : 'already posted'})`);
  return c.json({ ...res, now: new Date(now()).toISOString() });
});

app.get('/__dev/state', (c) =>
  c.json({
    now: new Date(now()).toISOString(),
    posts: reddit.posts,
    stickies: reddit.stickies,
    replies: reddit.replies,
    flairs: reddit.flairs,
    subscribes: reddit.subscribes,
    realtime: realtime.sent,
  }),
);

// Epoch = today 00:00 UTC, then today's palette and post (the second run only reports the day).
await onInstall(deps);
const boot = await runDaily(deps);
serve({ fetch: app.fetch, port: PORT }, () => {
  console.log(`[dev] stipple api on http://localhost:${PORT} (fakes), day ${boot.day}; user via x-dev-user or ?user=`);
});
