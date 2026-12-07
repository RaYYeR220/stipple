import { describe, expect, it } from 'vitest';
import type { SlotResult, SlotVia } from '../../shared/types';
import { formatSeen, nextOpen, parseSeen } from './progress';

const r = (via: SlotVia): SlotResult => ({ cueId: 'c', guess: null, target: { x: 0, y: 0 }, match: 50, percentile: null, via });
const none = [null, null, null, null, null];

describe('nextOpen', () => {
  it('starts at the first slot still to play', () => {
    expect(nextOpen(none, new Set())).toBe(0);
    expect(nextOpen([r('play'), r('play'), null, null, null], new Set())).toBe(2);
  });

  it('shows an unseen pre-filled slot before moving on', () => {
    expect(nextOpen([r('fresh'), null, null, null, null], new Set())).toBe(0);
    expect(nextOpen([r('fresh'), null, null, null, null], new Set([0]))).toBe(1);
    expect(nextOpen([r('play'), r('play'), r('author'), null, null], new Set(), 2)).toBe(2);
  });

  it('returns 5 when everything is played or seen', () => {
    expect(nextOpen([r('play'), r('play'), r('play'), r('play'), r('play')], new Set())).toBe(5);
    expect(nextOpen([r('play'), r('fresh'), r('play'), r('play'), r('author')], new Set([1, 4]))).toBe(5);
  });

  it('searches from a given slot', () => {
    expect(nextOpen([r('play'), null, null, null, null], new Set(), 3)).toBe(3);
    expect(nextOpen(none, new Set(), 5)).toBe(5);
  });
});

describe('seen slots', () => {
  it('round-trips and ignores junk', () => {
    expect(formatSeen(parseSeen('3,0'))).toBe('0,3');
    expect([...parseSeen('x,9,-1,2')]).toEqual([2]);
    expect(parseSeen(null).size).toBe(0);
  });
});
