const DAY_MS = 86_400_000;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Index by UTC weekday (0 = Sunday).
const TIERS: (1 | 2 | 3)[][] = [
  [2, 2, 3, 3, 3],
  [1, 1, 1, 2, 2],
  [1, 1, 2, 2, 2],
  [1, 2, 2, 2, 3],
  [1, 2, 2, 3, 3],
  [2, 2, 2, 3, 3],
  [2, 2, 3, 3, 3],
];

export function startOfUtcDay(ms: number): number {
  return Math.floor(ms / DAY_MS) * DAY_MS;
}

/** 1-based day number; day 1 starts at epochMs. */
export function dayIndex(epochMs: number, nowMs: number): number {
  return Math.floor((nowMs - epochMs) / DAY_MS) + 1;
}

export function dayStartMs(epochMs: number, n: number): number {
  return epochMs + (n - 1) * DAY_MS;
}

export function dayLabel(epochMs: number, n: number): string {
  const d = new Date(dayStartMs(epochMs, n));
  return `${WEEKDAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

export function weekdayTiers(epochMs: number, n: number): (1 | 2 | 3)[] {
  return [...(TIERS[new Date(dayStartMs(epochMs, n)).getUTCDay()] ?? [])];
}
