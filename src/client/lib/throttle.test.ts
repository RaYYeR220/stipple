import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { throttle } from './throttle';

describe('throttle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });
  afterEach(() => vi.useRealTimers());

  it('runs the first call at once', () => {
    const fn = vi.fn();
    throttle(fn, 2000)();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('collapses a burst into one trailing run at the end of the window', () => {
    const fn = vi.fn();
    const t = throttle(fn, 2000);
    t();
    vi.advanceTimersByTime(300);
    t();
    t();
    t();
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1699);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('never runs twice within the window', () => {
    const fn = vi.fn();
    const t = throttle(fn, 2000);
    const at: number[] = [];
    fn.mockImplementation(() => at.push(Date.now()));
    for (let ms = 0; ms < 10_000; ms += 100) {
      t();
      vi.advanceTimersByTime(100);
    }
    for (let i = 1; i < at.length; i++) expect(at[i]! - at[i - 1]!).toBeGreaterThanOrEqual(2000);
    expect(at).toEqual([0, 2000, 4000, 6000, 8000, 10000]);
  });

  it('runs at once again after a quiet window', () => {
    const fn = vi.fn();
    const t = throttle(fn, 2000);
    t();
    vi.advanceTimersByTime(5000);
    t();
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('cancel drops the pending trailing run', () => {
    const fn = vi.fn();
    const t = throttle(fn, 2000);
    t();
    t();
    t.cancel();
    vi.advanceTimersByTime(5000);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
