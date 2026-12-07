/** Mirrors the `redis` client from `@devvit/web/server` (v0.15.6) so it can be passed straight through. */
export type ZMember = { member: string; score: number };
export type ZRangeOpts = { by: 'rank' | 'score'; reverse?: boolean };

export type Kv = {
  get(k: string): Promise<string | undefined>;
  /** Real client resolves with a status string; callers ignore the value. */
  set(k: string, v: string, opts?: { expiration?: Date; nx?: boolean; xx?: boolean }): Promise<unknown>;
  del(...k: string[]): Promise<void>;
  incrBy(k: string, n: number): Promise<number>;
  expire(k: string, seconds: number): Promise<void>;
  hGet(k: string, f: string): Promise<string | undefined>;
  hSet(k: string, fieldValues: Record<string, string>): Promise<number>;
  hSetNX(k: string, f: string, v: string): Promise<number>;
  hGetAll(k: string): Promise<Record<string, string>>;
  hIncrBy(k: string, f: string, n: number): Promise<number>;
  hDel(k: string, fields: string[]): Promise<number>;
  hLen(k: string): Promise<number>;
  zAdd(k: string, ...members: ZMember[]): Promise<number>;
  zRem(k: string, members: string[]): Promise<number>;
  zRange(k: string, start: number | string, stop: number | string, opts?: ZRangeOpts): Promise<ZMember[]>;
  zScore(k: string, m: string): Promise<number | undefined>;
  zRank(k: string, m: string): Promise<number | undefined>;
  zCard(k: string): Promise<number>;
  zIncrBy(k: string, m: string, n: number): Promise<number>;
};

export type Ctx = { userId?: string; username?: string; postId?: string; subredditName: string };

export type RedditSettings = { minPlays: number; requireApproval: boolean; flagLimit: number };

export type RedditPort = {
  submitDailyPost(a: { title: string; textFallback: string; day: number }): Promise<{ postId: string }>;
  stickyComment(postId: string, text: string): Promise<{ commentId: string }>;
  replyAsUser(commentId: string, text: string): Promise<void>;
  setUserFlair(username: string, text: string): Promise<void>;
  snoovatar(username: string): Promise<string | undefined>;
  isModerator(username: string): Promise<boolean>;
  settings(): Promise<RedditSettings>;
  subscribe(): Promise<void>;
};

export type RealtimePort = { send(channel: string, msg: unknown): Promise<void> };

/** A palette dot that was newly placed (never a replay). `total` is set when it completed the day. */
export type DotEvent = { day: number; uid: string; slot: number; total: number | null };

/** Play telemetry (Devvit Journeys in production). Optional, and its failures never fail a request. */
export type TelemetryPort = { dotPlaced(e: DotEvent): Promise<void> };

export type Deps = { kv: Kv; reddit: RedditPort; realtime: RealtimePort; ctx: () => Ctx; now: () => number; telemetry?: TelemetryPort };
