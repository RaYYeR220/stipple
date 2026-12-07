import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChannelPool } from './channels';

function pool(grace = 10_000) {
  const connect = vi.fn<(ch: string, emit: (m: number) => void) => void>();
  const disconnect = vi.fn<(ch: string) => void>();
  return { p: new ChannelPool<number>(connect, disconnect, grace), connect, disconnect };
}

describe('ChannelPool', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('opens one connection per channel, however many listeners', () => {
    const { p, connect } = pool();
    p.subscribe('day_1', () => {});
    p.subscribe('day_1', () => {});
    p.subscribe('day_2', () => {});
    expect(connect.mock.calls.map((c) => c[0])).toEqual(['day_1', 'day_2']);
  });

  it('fans messages out to the current listeners only', () => {
    const { p, connect } = pool();
    const a = vi.fn();
    const b = vi.fn();
    const offA = p.subscribe('day_1', a);
    p.subscribe('day_1', b);
    const emit = connect.mock.calls[0]![1];
    emit(1);
    offA();
    emit(2);
    expect(a.mock.calls).toEqual([[1]]);
    expect(b.mock.calls).toEqual([[1], [2]]);
  });

  it('keeps the connection through a short gap (reveal → next cue)', () => {
    const { p, connect, disconnect } = pool();
    const off = p.subscribe('day_1', () => {});
    off();
    vi.advanceTimersByTime(3_000);
    p.subscribe('day_1', () => {});
    vi.advanceTimersByTime(60_000);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(disconnect).not.toHaveBeenCalled();
    expect(p.isOpen('day_1')).toBe(true);
  });

  it('disconnects once the grace runs out with nobody listening, and reopens on demand', () => {
    const { p, connect, disconnect } = pool();
    const off = p.subscribe('day_1', () => {});
    off();
    vi.advanceTimersByTime(9_999);
    expect(disconnect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(disconnect.mock.calls).toEqual([['day_1']]);
    expect(p.isOpen('day_1')).toBe(false);
    p.subscribe('day_1', () => {});
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it('treats a second unsubscribe as a no-op', () => {
    const { p, disconnect } = pool();
    const off = p.subscribe('day_1', () => {});
    const keep = vi.fn();
    p.subscribe('day_1', keep);
    off();
    off();
    vi.advanceTimersByTime(20_000);
    expect(disconnect).not.toHaveBeenCalled();
    p.emit('day_1', 7);
    expect(keep).toHaveBeenCalledWith(7);
  });
});
