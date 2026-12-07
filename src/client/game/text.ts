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

/** The second half of the reveal caption; null when the crowd is too small to compare against. */
export function standing(percentile: number | null, crowdN: number, scope: string): string | null {
  if (crowdN < 3 || percentile === null) return null;
  if (percentile <= 0) return 'the crowd was closer on this one';
  if (percentile >= 100) return `closer than all of ${scope} so far`;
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
 * a warm word keyed to the score instead of a ranking.
 */
export function resultLine(percentile: number | null, total: number): string {
  if (percentile === null) return 'one of the first to finish today';
  if (percentile <= 0) {
    if (total >= 400) return 'a sharp eye today';
    if (total >= 250) return 'a solid read';
    return 'a hard set — tomorrow’s five are new';
  }
  if (percentile >= 100) return 'closer than everyone today so far';
  return `closer than ${percentile}% of today’s players`;
}

export function streakText(streak: number): string {
  return streak > 0 ? `${fmt(streak)}-day streak` : 'Streak starts today';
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
