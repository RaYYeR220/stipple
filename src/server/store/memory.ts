import type { Ctx, Kv, RealtimePort, RedditPort, RedditSettings, ZMember, ZRangeOpts } from '../ports';

function sliceRank<T>(arr: T[], start: number, stop: number): T[] {
  const n = arr.length;
  let s = start < 0 ? n + start : start;
  let e = stop < 0 ? n + stop : stop;
  s = Math.max(0, s);
  e = Math.min(n - 1, e);
  return s > e ? [] : arr.slice(s, e + 1);
}

export class MemoryKv implements Kv {
  private strs = new Map<string, string>();
  private hashes = new Map<string, Map<string, string>>();
  private zsets = new Map<string, Map<string, number>>();
  /** key -> absolute deadline (ms epoch); recorded only, never enforced. */
  readonly expires = new Map<string, number>();
  constructor(private clock: () => number = () => Date.now()) {}

  async get(k: string) {
    return this.strs.get(k);
  }
  async set(k: string, v: string, opts?: { expiration?: Date; nx?: boolean; xx?: boolean }) {
    const has = this.strs.has(k);
    if ((opts?.nx && has) || (opts?.xx && !has)) return '';
    this.strs.set(k, v);
    if (opts?.expiration) this.expires.set(k, opts.expiration.getTime());
    return 'OK';
  }
  async del(...ks: string[]) {
    for (const k of ks) {
      this.strs.delete(k);
      this.hashes.delete(k);
      this.zsets.delete(k);
      this.expires.delete(k);
    }
  }
  async incrBy(k: string, n: number) {
    const v = Number(this.strs.get(k) ?? 0) + n;
    this.strs.set(k, String(v));
    return v;
  }
  async expire(k: string, seconds: number) {
    this.expires.set(k, this.clock() + seconds * 1000);
  }
  private h(k: string) {
    let m = this.hashes.get(k);
    if (!m) this.hashes.set(k, (m = new Map()));
    return m;
  }
  async hGet(k: string, f: string) {
    return this.hashes.get(k)?.get(f);
  }
  async hSet(k: string, o: Record<string, string>) {
    const m = this.h(k);
    let added = 0;
    for (const [f, v] of Object.entries(o)) {
      if (!m.has(f)) added++;
      m.set(f, v);
    }
    return added;
  }
  async hSetNX(k: string, f: string, v: string) {
    const m = this.h(k);
    if (m.has(f)) return 0;
    m.set(f, v);
    return 1;
  }
  async hGetAll(k: string) {
    return Object.fromEntries(this.hashes.get(k) ?? []);
  }
  async hIncrBy(k: string, f: string, n: number) {
    const m = this.h(k);
    const v = Number(m.get(f) ?? 0) + n;
    m.set(f, String(v));
    return v;
  }
  async hDel(k: string, fields: string[]) {
    const m = this.hashes.get(k);
    let c = 0;
    for (const f of fields) if (m?.delete(f)) c++;
    return c;
  }
  async hLen(k: string) {
    return this.hashes.get(k)?.size ?? 0;
  }
  private z(k: string) {
    let m = this.zsets.get(k);
    if (!m) this.zsets.set(k, (m = new Map()));
    return m;
  }
  private sorted(k: string): ZMember[] {
    return [...(this.zsets.get(k) ?? [])]
      .map(([member, score]) => ({ member, score }))
      .sort((a, b) => a.score - b.score || (a.member < b.member ? -1 : a.member > b.member ? 1 : 0));
  }
  async zAdd(k: string, ...ms: ZMember[]) {
    const z = this.z(k);
    let added = 0;
    for (const { member, score } of ms) {
      if (!z.has(member)) added++;
      z.set(member, score);
    }
    return added;
  }
  async zRem(k: string, members: string[]) {
    const z = this.zsets.get(k);
    let c = 0;
    for (const m of members) if (z?.delete(m)) c++;
    return c;
  }
  async zRange(k: string, start: number | string, stop: number | string, opts?: ZRangeOpts) {
    const all = this.sorted(k);
    const by = opts?.by ?? 'rank';
    if (by === 'rank') {
      const list = opts?.reverse ? all.reverse() : all;
      return sliceRank(list, Number(start), Number(stop));
    }
    // By score: with reverse, Redis takes (max, min) as (start, stop).
    const a = Number(start);
    const b = Number(stop);
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const inR = all.filter((m) => m.score >= lo && m.score <= hi);
    return opts?.reverse ? inR.reverse() : inR;
  }
  async zScore(k: string, m: string) {
    return this.zsets.get(k)?.get(m);
  }
  async zRank(k: string, m: string) {
    const i = this.sorted(k).findIndex((x) => x.member === m);
    return i < 0 ? undefined : i;
  }
  async zCard(k: string) {
    return this.zsets.get(k)?.size ?? 0;
  }
  async zIncrBy(k: string, m: string, n: number) {
    const z = this.z(k);
    const v = (z.get(m) ?? 0) + n;
    z.set(m, v);
    return v;
  }
}

export class FakeReddit implements RedditPort {
  posts: { title: string; textFallback: string; day: number }[] = [];
  stickies: { postId: string; text: string }[] = [];
  replies: { commentId: string; text: string }[] = [];
  flairs: { username: string; text: string }[] = [];
  subscribes = 0;
  moderators = new Set<string>();
  avatars = new Map<string, string>();
  private cfg: RedditSettings;
  constructor(settings: Partial<RedditSettings> = {}) {
    this.cfg = { minPlays: 5, requireApproval: false, flagLimit: 3, ...settings };
  }
  async submitDailyPost(a: { title: string; textFallback: string; day: number }) {
    this.posts.push(a);
    return { postId: `t3_post${this.posts.length}` };
  }
  async stickyComment(postId: string, text: string) {
    this.stickies.push({ postId, text });
    return { commentId: `t1_c${this.stickies.length}` };
  }
  async replyAsUser(commentId: string, text: string) {
    this.replies.push({ commentId, text });
  }
  async setUserFlair(username: string, text: string) {
    this.flairs.push({ username, text });
  }
  async snoovatar(username: string) {
    return this.avatars.get(username);
  }
  async isModerator(username: string) {
    return this.moderators.has(username);
  }
  async settings() {
    return { ...this.cfg };
  }
  async subscribe() {
    this.subscribes++;
  }
}

export class FakeRealtime implements RealtimePort {
  sent: { channel: string; msg: unknown }[] = [];
  async send(channel: string, msg: unknown) {
    this.sent.push({ channel, msg });
  }
}

export const fakeCtx = (over: Partial<Ctx> = {}): Ctx => ({ subredditName: 'stipple_test', ...over });
