import { Hono } from 'hono';
import type { Context, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { UiResponse } from '@devvit/web/shared';
import { atlas } from './game/atlas';
import { board } from './game/boards';
import { getCard } from './game/card';
import { getCrowd } from './game/crowdView';
import { HttpError } from './game/errors';
import { flag } from './game/flags';
import { setFlair } from './game/flair';
import { freshGuess, nextFresh } from './game/fresh';
import { deal, submitCue } from './game/give';
import { submitGuess } from './game/guess';
import { getPainting } from './game/painting';
import { modAction, modAddHouse, modQueue } from './game/mod';
import { share, subscribe } from './game/share';
import { getToday } from './game/today';
import {
  boardKind,
  cueBody,
  dayBody,
  dayQuery,
  emptyBody,
  flagBody,
  flairBody,
  freshGuessBody,
  guessBody,
  idParam,
  modActionBody,
  modHouseBody,
  postDeleteBody,
} from './http/validate';
import { onInstall, runDaily } from './jobs/daily';
import { onPostDeleted } from './jobs/postDelete';
import type { Deps } from './ports';
import { getDay } from './store/repo';

/** Largest JSON body an /api route accepts. */
export const MAX_BODY = 8 * 1024;

export type AppOptions = {
  /** Runs before every route (the Devvit wiring resolves the username here; the dev server picks its user). */
  middleware?: MiddlewareHandler[];
};

/** The request body as JSON; `undefined` when empty. */
async function json(c: Context): Promise<unknown> {
  const raw = await c.req.text();
  if (raw.trim() === '') return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new HttpError(400, 'body must be JSON');
  }
}

export const postUrl = (subredditName: string, postId: string): string =>
  `https://www.reddit.com/r/${subredditName}/comments/${postId.replace(/^t3_/, '')}/`;

/** Every game route over HTTP. Services do the work; this layer parses, validates shapes and maps errors. */
export function createApp(deps: Deps, opts: AppOptions = {}): Hono {
  const app = new Hono();
  for (const m of opts.middleware ?? []) app.use('*', m);
  app.use('/api/*', async (c, next) => {
    c.header('cache-control', 'no-store');
    await next();
  });
  app.use('/api/*', bodyLimit({ maxSize: MAX_BODY, onError: (c) => c.json({ error: 'body too large' }, 413) }));

  // Daily palette.
  app.get('/api/today', async (c) => c.json(await getToday(deps, dayQuery(c.req.query('day')))));
  app.get('/api/card', async (c) => c.json(await getCard(deps, dayQuery(c.req.query('day')))));
  app.post('/api/guess', async (c) => c.json(await submitGuess(deps, guessBody(await json(c)))));
  app.get('/api/crowd/:id', async (c) => c.json(await getCrowd(deps, idParam(c.req.param('id')))));

  // Giving a cue. Dealing spends one of the day's deals, so it is POST only.
  app.post('/api/deal', async (c) => {
    emptyBody(await json(c));
    return c.json(await deal(deps));
  });
  app.post('/api/cue', async (c) => c.json(await submitCue(deps, cueBody(await json(c)))));

  // Fresh round.
  app.get('/api/fresh', async (c) => c.json(await nextFresh(deps)));
  app.post('/api/fresh/guess', async (c) => c.json(await freshGuess(deps, freshGuessBody(await json(c)))));
  app.post('/api/flag', async (c) => c.json(await flag(deps, flagBody(await json(c)))));

  // Archive.
  app.get('/api/atlas', async (c) => c.json(await atlas(deps)));
  app.get('/api/painting', async (c) => c.json(await getPainting(deps, dayQuery(c.req.query('day')))));
  app.get('/api/board', async (c) => c.json(await board(deps, boardKind(c.req.query('kind')), dayQuery(c.req.query('day')))));

  // Reddit actions: POST only, each from its own explicit button.
  app.post('/api/share', async (c) => c.json(await share(deps, dayBody(await json(c)))));
  app.post('/api/subscribe', async (c) => {
    emptyBody(await json(c));
    return c.json(await subscribe(deps));
  });
  app.post('/api/flair', async (c) => c.json(await setFlair(deps, flairBody(await json(c)))));

  // Mod desk.
  app.get('/api/mod/queue', async (c) => c.json(await modQueue(deps)));
  app.post('/api/mod/action', async (c) => c.json(await modAction(deps, modActionBody(await json(c)))));
  app.post('/api/mod/house', async (c) => c.json(await modAddHouse(deps, modHouseBody(await json(c)))));

  // Devvit internal endpoints (scheduler, triggers, menu). Bodies are the platform's; only onPostDelete reads one.
  app.post('/internal/scheduler/daily', async (c) => c.json(await runDaily(deps)));
  app.post('/internal/triggers/on-app-install', async (c) => {
    await onInstall(deps);
    return c.json({ ok: true });
  });
  app.post('/internal/triggers/on-post-delete', async (c) => c.json(await onPostDeleted(deps, postDeleteBody(await json(c)))));
  app.post('/internal/menu/post-now', async (c) => {
    try {
      const { day, created } = await runDaily(deps);
      const postId = (await getDay(deps.kv, day))?.postId;
      if (!postId) return c.json<UiResponse>({ showToast: `Stipple #${day} is being posted. Try again in a minute.` });
      return c.json<UiResponse>({
        showToast: created ? { text: `Posted Stipple #${day}.`, appearance: 'success' } : `Stipple #${day} is already posted.`,
        navigateTo: postUrl(deps.ctx().subredditName, postId),
      });
    } catch (e) {
      // 200 so the client shows the toast; the failure itself is in the logs.
      console.error('post-now failed', e);
      return c.json<UiResponse>({ showToast: "Couldn't post today's palette. Check the app logs." });
    }
  });

  app.notFound((c) => c.json({ error: 'not found' }, 404));
  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status as ContentfulStatusCode);
    console.error(`${c.req.method} ${c.req.path} failed`, err);
    return c.json({ error: 'internal' }, 500);
  });
  return app;
}
