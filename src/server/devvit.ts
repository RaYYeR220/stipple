import { context, realtime, reddit, redis, settings } from '@devvit/web/server';
import { isT1, isT3 } from '@devvit/web/shared';
import type { JsonValue } from '@devvit/web/shared';
import { telemetry } from '@devvit/analytics/server/reddit';
import type { MiddlewareHandler } from 'hono';
import { createJourneys } from './journeys';
import type { Ctx, Deps, Kv, RedditPort, RedditSettings } from './ports';

/** Documented defaults, used while a subreddit has not saved its settings. */
export const DEFAULT_SETTINGS: RedditSettings = { minPlays: 5, requireApproval: false, flagLimit: 3 };

/**
 * Usernames looked up for requests whose context carries a user id but no name, keyed by the
 * request's metadata object (one per request, so entries die with it).
 */
const lookedUp = new WeakMap<object, string>();

/** Fills in the username for the rest of the request when Devvit's context lacks it. */
export const resolveUsername: MiddlewareHandler = async (_c, next) => {
  try {
    if (context.userId !== undefined && context.username === undefined) {
      const name = await reddit.getCurrentUsername();
      if (name !== undefined) lookedUp.set(context.metadata, name);
    }
  } catch (e) {
    console.error('getCurrentUsername failed', e);
  }
  await next();
};

function ctx(): Ctx {
  const c: Ctx = { subredditName: context.subredditName };
  if (context.userId !== undefined) c.userId = context.userId;
  const name = context.username ?? lookedUp.get(context.metadata);
  if (name !== undefined) c.username = name;
  if (context.postId !== undefined) c.postId = context.postId;
  return c;
}

function whole(v: unknown, min: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= min ? Math.floor(v) : fallback;
}

const redditPort: RedditPort = {
  async submitDailyPost({ title, textFallback, day }) {
    // `entry: 'default'` is the inline card (splash.html); the game opens from it in expanded mode.
    const post = await reddit.submitCustomPost({
      title,
      entry: 'default',
      textFallback: { text: textFallback },
      postData: { day },
    });
    return { postId: post.id };
  },

  async stickyComment(postId, text) {
    if (!isT3(postId)) throw new Error(`not a post id: ${postId}`);
    const comment = await reddit.submitComment({ id: postId, text, runAs: 'APP' });
    try {
      await comment.distinguish(true);
    } catch (e) {
      // The comment exists and still works as the reply target; re-posting it would duplicate it.
      console.error(`distinguish/sticky of ${comment.id} failed`, e);
    }
    return { commentId: comment.id };
  },

  async replyAsUser(commentId, text) {
    if (!isT1(commentId)) throw new Error(`not a comment id: ${commentId}`);
    await reddit.submitComment({ id: commentId, text, runAs: 'USER' });
  },

  async setUserFlair(username, text) {
    await reddit.setUserFlair({ subredditName: context.subredditName, username, text });
  },

  async snoovatar(username) {
    return reddit.getSnoovatarUrl(username);
  },

  async isModerator(username) {
    const mods = await reddit.getModerators({ subredditName: context.subredditName, username }).all();
    const want = username.toLowerCase();
    return mods.some((m) => m.username.toLowerCase() === want);
  },

  async settings() {
    let values: unknown[];
    try {
      values = await Promise.all([settings.get('minPlays'), settings.get('requireApproval'), settings.get('flagLimit')]);
    } catch (e) {
      // Never let a settings outage block the daily post or a flag: run on the defaults.
      console.error('settings read failed; using defaults', e);
      return { ...DEFAULT_SETTINGS };
    }
    const [minPlays, requireApproval, flagLimit] = values;
    return {
      minPlays: whole(minPlays, 0, DEFAULT_SETTINGS.minPlays),
      requireApproval: typeof requireApproval === 'boolean' ? requireApproval : DEFAULT_SETTINGS.requireApproval,
      flagLimit: whole(flagLimit, 1, DEFAULT_SETTINGS.flagLimit),
    };
  },

  async subscribe() {
    await reddit.subscribeToCurrentSubreddit();
  },
};

/** The production ports: Devvit's redis, reddit, realtime, request context, settings and Journeys. */
export function devvitDeps(): Deps {
  const kv: Kv = redis;
  return {
    kv,
    reddit: redditPort,
    realtime: { send: (channel, msg) => realtime.send(channel, msg as JsonValue) },
    ctx,
    now: () => Date.now(),
    telemetry: createJourneys(kv, telemetry),
  };
}
