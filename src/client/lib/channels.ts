/** Default time a channel stays open after its last listener leaves (reveal → next cue). */
export const CHANNEL_GRACE_MS = 10_000;

/**
 * Reference-counted channels: one connection per channel name, fanned out to listeners. When
 * the last listener leaves, the connection lingers for `graceMs`, so a listener that comes
 * straight back (the next cue's reveal) reuses it instead of reconnecting.
 */
export class ChannelPool<M> {
  private readonly subs = new Map<string, Set<(m: M) => void>>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly open = new Set<string>();

  constructor(
    private readonly connect: (channel: string, emit: (m: M) => void) => void,
    private readonly disconnect: (channel: string) => void,
    private readonly graceMs = CHANNEL_GRACE_MS,
  ) {}

  /** Listens on `channel`; returns the unsubscribe (safe to call twice). */
  subscribe(channel: string, fn: (m: M) => void): () => void {
    const pending = this.timers.get(channel);
    if (pending !== undefined) {
      clearTimeout(pending);
      this.timers.delete(channel);
    }
    let set = this.subs.get(channel);
    if (!set) {
      set = new Set();
      this.subs.set(channel, set);
    }
    set.add(fn);
    if (!this.open.has(channel)) {
      this.open.add(channel);
      this.connect(channel, (m) => this.emit(channel, m));
    }
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const s = this.subs.get(channel);
      s?.delete(fn);
      if (s && s.size === 0) this.linger(channel);
    };
  }

  /** Delivers a message to the channel's current listeners. */
  emit(channel: string, m: M): void {
    for (const l of [...(this.subs.get(channel) ?? [])]) l(m);
  }

  isOpen(channel: string): boolean {
    return this.open.has(channel);
  }

  private linger(channel: string): void {
    if (this.timers.has(channel)) return;
    this.timers.set(
      channel,
      setTimeout(() => {
        this.timers.delete(channel);
        if ((this.subs.get(channel)?.size ?? 0) > 0) return;
        this.subs.delete(channel);
        this.open.delete(channel);
        this.disconnect(channel);
      }, this.graceMs),
    );
  }
}
