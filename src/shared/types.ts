import type { Pt } from './field';
import type { Split } from './split';

export type { Pt, Split };

export type Tier = 1 | 2 | 3;
export type CueSource = 'house' | 'community';
export type CueStatus = 'pending' | 'featured' | 'flagged' | 'removed';
export type Author = { name: string; avatarUrl?: string };
export type CuePublic = { id: string; text: string; source: CueSource; author?: Author; tier: Tier };
export type SlotVia = 'play' | 'fresh' | 'author';
export type SlotResult = { cueId: string; guess: Pt | null; target: Pt; match: number; percentile: number | null; via: SlotVia };
/** `bins` is a 64x32 grid in row-major order, holding counts. */
export type CrowdSnapshot = { n: number; points: Pt[]; bins: number[]; split: Split | null; mean: number | null };
/**
 * `day` is the post's day and `today` the current one: `day < today` is an earlier day, still playable,
 * whose new dots count for the player only. `todayPostUrl` is today's post (null until it is up).
 */
export type DayLink = { today: number; todayPostUrl: string | null };
/** `percentile` is the day total against the day's other finishers (null until done, or with fewer than 3 others). */
export type TodayResponse = DayLink & { day: number; label: string; cues: CuePublic[]; results: (SlotResult | null)[]; total: number | null; percentile: number | null; streak: number; players: number; dots: number; loggedIn: boolean; isMod: boolean; username?: string };
export type CardResponse = DayLink & { day: number; label: string; players: number; dots: number; mine: { strip: string[]; total: number } | null; yesterday: { cues: { text: string; hex: string }[] } | null; streak: number };
export type GuessRequest = { day: number; slot: number; x: number; y: number };
export type GuessResponse = { result: SlotResult; crowd: CrowdSnapshot; total: number | null; percentile: number | null; streak: number };
export type DealOption = { token: string; pt: Pt; hex: string; name: string };
export type DealResponse = { options: DealOption[]; cuesLeft: number };
export type CueRequest = { token: string; text: string };
export type CueResponse = { ok: true; cueId: string } | { ok: false; reason: 'dictionary' | 'colour-word' | 'blocked' | 'limit' | 'expired' | 'length' };
export type FreshResponse = { cue: CuePublic | null; remaining: number };
export type FreshGuessRequest = { cueId: string; x: number; y: number };
export type AtlasEntry = { cueId: string; text: string; at: Pt; target: Pt; plays: number; day: number; author?: string };
export type BoardRow = { rank: number; name: string; avatarUrl?: string; value: number; you?: boolean };
export type ModQueue = { pending: ModCue[]; flagged: ModCue[] };
export type ModCue = { id: string; text: string; hex: string; author: string; plays: number; mean: number | null; flags: number };
/** Sent on `day_{n}` after each new dot. Never a position: a stream of them would centroid to the target. `dots` = the day's dot count after it. */
export type RealtimePing = { cueId: string; day: number; dots: number };

/** Every dot on a revealed cue, as the subreddit's painting. `mine` is the requester's own dots of `day`, only once they finished it. */
export type PaintingResponse = { points: Pt[]; coverage: number; dots: number; days: number; mine: Pt[] | null };
