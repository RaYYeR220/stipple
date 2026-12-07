export const keys = {
  meta: 'meta',
  day: (n: number) => `d:${n}`,
  cue: (id: string) => `c:${id}`,
  guesses: (id: string) => `cg:${id}`,
  /** Dots placed after their day ended: same encoding as cg, scored for the player only, never crowd data. */
  lateGuesses: (id: string) => `cgl:${id}`,
  bins: (id: string) => `cb:${id}`,
  progress: (n: number, uid: string) => `up:${n}:${uid}`,
  board: (n: number) => `lb:${n}`,
  weekBoard: (week: string | number) => `lbg:${week}`,
  user: (uid: string) => `u:${uid}`,
  poolPending: 'pool:pending',
  bankUsed: 'bank:used',
  atlas: 'atlas',
  /** Per-day guard (set nx + expiry) around assembling and posting. */
  dailyLock: (n: number) => `lock:daily:${n}`,
  deal: (uid: string) => `deal:${uid}`,
  cueDay: (n: number, uid: string) => `cueday:${n}:${uid}`,
  flags: (id: string) => `flags:${id}`,
  streak: (uid: string) => `st:${uid}`,
  /** Hash uid -> '1': distinct users who placed a dot on day n's palette (players = hLen). */
  dayPlayers: (n: number) => `dp:${n}`,
  /** Counter: new guesses stored on day n's palette. */
  dayDots: (n: number) => `dd:${n}`,
};
