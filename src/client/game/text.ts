import type { CuePublic, CueResponse, Split } from '../../shared/types';

/** Copy that depends on data, kept pure so it can be tested. */

export const fmt = (n: number): string => n.toLocaleString('en-US');

export const plural = (n: number, one: string, many = `${one}s`): string => `${fmt(n)} ${n === 1 ? one : many}`;

/** "cue by u/name" for a community cue, "house cue" for a curated one. */
export function creditText(cue: Pick<CuePublic, 'source' | 'author'>): string {
  return cue.source === 'community' && cue.author ? `cue by u/${cue.author.name}` : 'house cue';
}

/** The honest state for a crowd too small to compare against. */
export const FIRST_DOTS = "You're one of the first dots on this cue";

/**
 * The second half of the reveal caption; null when the crowd is too small to compare against.
 * `closed`: the crowd is final (an earlier day), so nothing is "so far".
 */
export function standing(percentile: number | null, crowdN: number, scope: string, closed = false): string | null {
  if (crowdN < 3 || percentile === null) return null;
  if (percentile <= 0) return 'the crowd was closer on this one';
  if (percentile >= 100) return `closer than all of ${scope}${closed ? '' : ' so far'}`;
  return `closer than ${percentile}% of ${scope}`;
}

/** "94% match · closer than 81% of today's players", or just "94% match" for a small crowd. */
export function matchCaption(match: number, percentile: number | null, crowdN: number, scope: string): string {
  const s = standing(percentile, crowdN, scope);
  return s ? `${match}% match · ${s}` : `${match}% match`;
}

/** "The crowd split — 52% went sea green, 48% went deep blue"; shares are fractions. */
export function splitCaption(split: Split): string {
  const a = Math.round(split.shares[0] * 100);
  return `The crowd split — ${a}% went ${split.names[0]}, ${100 - a}% went ${split.names[1]}`;
}

/** The result's percentile line. */
export function dayStanding(percentile: number | null): string {
  if (percentile === null) return "You're one of the first to finish today";
  if (percentile <= 0) return 'The crowd read today better than you did';
  return `Better than ${percentile}% of today's players`;
}

/**
 * The line under the result's total: "closer than 81% of today’s players". When nobody did worse,
 * a warm word keyed to the score instead of a ranking. On an earlier day the ranking is against
 * that day's finishers, and nothing promises a tomorrow.
 */
export function resultLine(percentile: number | null, total: number, earlier = false): string {
  if (percentile === null) return earlier ? 'too few finished on this day to compare' : 'one of the first to finish today';
  if (percentile <= 0) {
    if (total >= 400) return earlier ? 'a sharp eye' : 'a sharp eye today';
    if (total >= 250) return 'a solid read';
    return earlier ? 'a hard set' : 'a hard set — tomorrow’s five are new';
  }
  if (percentile >= 100) return earlier ? 'closer than everyone who finished on this day' : 'closer than everyone today so far';
  return `closer than ${percentile}% of ${earlier ? 'this day’s' : 'today’s'} players`;
}

/** The player's current streak. An earlier day never starts one: only today's palette does. */
export function streakText(streak: number, earlier = false): string {
  if (streak > 0) return `${fmt(streak)}-day streak`;
  return earlier ? 'Play today’s palette to start a streak' : 'Streak starts today';
}

/**
 * An earlier day's post: still playable, but a dot placed after its day is scored for the player
 * only (never its crowd, its leaderboard or the painting), so its copy never says "today".
 */
export const isEarlier = (d: { day: number; today: number }): boolean => d.day < d.today;

/** Said before any dot is placed on an earlier day. */
export const EARLIER_NOTE = 'This is an earlier day — your dots count for you, not for this day’s crowd.';

/** On an earlier day's result, true whether the player finished on the day or after it. */
export const EARLIER_RESULT_NOTE = 'This is an earlier day — dots placed after it count for you, not for this day’s crowd.';

export const TODAY_LINK = 'Today’s palette →';

/** Whose dots a slot's percentile is against. */
export const playersScope = (earlier: boolean): string => (earlier ? "this day's players" : "today's players");

/** The card's button: play the day, or, once done, see its crowd. */
export function playLabel(done: boolean, earlier: boolean): string {
  if (done) return 'See the crowd';
  return earlier ? 'Play this day’s five' : 'Play today’s five';
}

/** "dots today" after a count; "dots on this day" on an earlier day. */
export const dotsWord = (n: number, earlier: boolean): string => `${n === 1 ? 'dot' : 'dots'} ${earlier ? 'on this day' : 'today'}`;

/** "12 dots today", "Be the first dot today"; on an earlier day "12 dots on this day", "No dots on this day". */
export function dotCount(n: number, earlier: boolean): string {
  if (n > 0) return `${fmt(n)} ${dotsWord(n, earlier)}`;
  return earlier ? 'No dots on this day' : 'Be the first dot today';
}

/** The day leaderboard's tab and its empty state. */
export function dayBoard(earlier: boolean): { label: string; empty: string } {
  return earlier
    ? { label: 'This day', empty: 'Nobody finished this palette on its day.' }
    : { label: 'Today', empty: 'No finished palettes yet today. Be the first.' };
}

/** After the painting's coverage on the card: when the player's dots join it, or its size. */
export function paintingExtra(p: { dots: number; days: number }, done: boolean, earlier: boolean): string {
  if (done && !earlier) return ' · your dots join it at 00:00 UTC';
  return ` · ${plural(p.dots, 'dot')} over ${plural(p.days, 'day')}`;
}

type Reason = Extract<CueResponse, { ok: false }>['reason'];

/** Why a cue was refused, in the player's terms. */
export function cueReason(reason: Reason): string {
  switch (reason) {
    case 'dictionary':
      return "One of those words isn't in Stipple's dictionary. Try everyday words.";
    case 'colour-word':
      return 'No colour words: name a thing, a place or a feeling instead.';
    case 'blocked':
      return "That cue can't be used. Try different words.";
    case 'limit':
      return "That's your three cues for today. Come back tomorrow.";
    case 'expired':
      return 'These colours have expired. Deal new ones.';
    case 'length':
      return 'Keep it to one or two words, 24 letters at most.';
  }
}

/** Client-side check before sending (the server has the final say). Null when fine. */
export function cueDraftProblem(text: string): string | null {
  const t = text.trim().replace(/\s+/g, ' ');
  if (t === '') return 'Type one or two words.';
  if (t.length > 24) return 'Keep it to 24 letters at most.';
  if (t.split(' ').length > 2) return 'One or two words only.';
  if (!/^[a-z' -]+$/i.test(t)) return 'Letters only, please.';
  return null;
}
