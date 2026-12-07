import { describe, expect, it } from 'vitest';
import { dayIndex, dayLabel, dayStartMs, startOfUtcDay, weekdayTiers } from './day';

const epoch = Date.UTC(2026, 11, 7);

describe('day maths', () => {
  it('indexes days from 1', () => {
    expect(dayIndex(epoch, epoch)).toBe(1);
    expect(dayIndex(epoch, epoch + 86_399_999)).toBe(1);
    expect(dayIndex(epoch, epoch + 86_400_000)).toBe(2);
  });
  it('day start and utc start', () => {
    expect(dayStartMs(epoch, 1)).toBe(epoch);
    expect(dayStartMs(epoch, 3)).toBe(epoch + 2 * 86_400_000);
    expect(startOfUtcDay(epoch + 12345)).toBe(epoch);
  });
  it('labels in UTC', () => {
    expect(dayLabel(epoch, 1)).toBe('Monday, Dec 7');
    expect(dayLabel(epoch, 8)).toBe('Monday, Dec 14');
    expect(dayLabel(epoch, 7)).toBe('Sunday, Dec 13');
  });
  it('weekday tiers', () => {
    expect(weekdayTiers(epoch, 1)).toEqual([1, 1, 1, 2, 2]);
    expect(weekdayTiers(epoch, 7)).toEqual([2, 2, 3, 3, 3]);
    expect(weekdayTiers(epoch, 2)).toEqual([1, 1, 2, 2, 2]);
    expect(weekdayTiers(epoch, 3)).toEqual([1, 2, 2, 2, 3]);
    expect(weekdayTiers(epoch, 4)).toEqual([1, 2, 2, 3, 3]);
    expect(weekdayTiers(epoch, 5)).toEqual([2, 2, 2, 3, 3]);
    expect(weekdayTiers(epoch, 6)).toEqual([2, 2, 3, 3, 3]);
  });
});
