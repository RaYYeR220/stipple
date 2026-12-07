import { COLOUR_WORDS, isBlocked } from './bans';
import { WORDS } from './words';

export const MAX_CUE_WORDS = 2;
export const MAX_CUE_CHARS = 24;

export type CueTextCheck =
  | { ok: true; norm: string }
  | { ok: false; reason: 'dictionary' | 'colour-word' | 'blocked' | 'length' };

let dictionary: Set<string> | null = null;

function words(): Set<string> {
  dictionary ??= new Set(WORDS.split('\n'));
  return dictionary;
}

/** Lower-case, trimmed, single-spaced. */
export function normaliseCue(text: string): string {
  return text.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

/** A word a player may use in a cue: common English, not a colour word, not blocked. */
export function isDictionaryWord(w: string): boolean {
  const word = normaliseCue(w);
  return words().has(word) && !COLOUR_WORDS.has(word) && !isBlocked([word]);
}

/** Checks a player's cue: 1–2 dictionary words, at most 24 characters, no colour words, nothing blocked. */
export function validateCueText(text: string): CueTextCheck {
  const norm = normaliseCue(text);
  const parts = norm === '' ? [] : norm.split(' ');
  if (parts.length === 0 || parts.length > MAX_CUE_WORDS || norm.length > MAX_CUE_CHARS) {
    return { ok: false, reason: 'length' };
  }
  if (parts.some((w) => COLOUR_WORDS.has(w))) return { ok: false, reason: 'colour-word' };
  if (isBlocked(parts)) return { ok: false, reason: 'blocked' };
  if (!parts.every((w) => words().has(w))) return { ok: false, reason: 'dictionary' };
  return { ok: true, norm };
}
