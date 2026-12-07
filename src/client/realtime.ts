import { connectRealtime, disconnectRealtime } from '@devvit/web/client';
import type { RealtimePing } from '../shared/types';
import { ChannelPool } from './lib/channels';
import { inReddit } from './platform';

/**
 * Live pings for a day on `day_<n>`. A ping carries the cue and the day's dot count, never a
 * position: whoever shows a crowd refetches it. One connection per day channel, kept through the
 * short gaps between reveals (see ChannelPool).
 */

const devPolls = new Map<string, ReturnType<typeof setInterval>>();

function isPing(m: unknown): m is RealtimePing {
  if (typeof m !== 'object' || m === null) return false;
  const o = m as Record<string, unknown>;
  return typeof o.cueId === 'string' && typeof o.day === 'number' && typeof o.dots === 'number';
}

function open(channel: string, emit: (p: RealtimePing) => void): void {
  const deliver = (msg: unknown) => {
    if (isPing(msg)) emit(msg);
  };
  if (inReddit) {
    try {
      connectRealtime({ channel, onMessage: deliver });
    } catch (e) {
      console.error('realtime connect failed', e);
    }
    return;
  }
  if (import.meta.env.DEV) {
    // Local dev: replay what the fake server "sent", so live dots can be tried without Reddit.
    let seen = -1;
    const poll = async () => {
      try {
        const r = await fetch('/__dev/state');
        const s = (await r.json()) as { realtime: { channel: string; msg: unknown }[] };
        const mine = s.realtime.filter((m) => m.channel === channel);
        if (seen >= 0) for (const m of mine.slice(seen)) deliver(m.msg);
        seen = mine.length;
      } catch {
        // dev server gone; try again next tick
      }
    };
    void poll();
    devPolls.set(channel, setInterval(() => void poll(), 2500));
  }
}

function close(channel: string): void {
  if (inReddit) {
    try {
      disconnectRealtime(channel);
    } catch (e) {
      console.error('realtime disconnect failed', e);
    }
  }
  const t = devPolls.get(channel);
  if (t !== undefined) clearInterval(t);
  devPolls.delete(channel);
}

const pool = new ChannelPool<RealtimePing>(open, close);

/** Listens to day `n`'s pings; returns the unsubscribe. */
export function onDayPing(day: number, fn: (p: RealtimePing) => void): () => void {
  return pool.subscribe(`day_${day}`, fn);
}
