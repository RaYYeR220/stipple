import { BLOCKED_BIGRAMS, BLOCKED_WORDS } from './blocked';

export { COLOUR_WORDS } from './colours';

let words: Set<string> | null = null;
let pairs: Set<string> | null = null;

function lists(): [Set<string>, Set<string>] {
  words ??= new Set(BLOCKED_WORDS.split('\n'));
  pairs ??= new Set(BLOCKED_BIGRAMS.split('\n'));
  return [words, pairs];
}

/**
 * True when normalised cue words are offensive on their own, when two words
 * spell a blocked word once joined ("tea bagging"), or when two innocent words
 * make an offensive pair ("camel toe").
 */
export function isBlocked(parts: readonly string[]): boolean {
  const [blockedWords, blockedPairs] = lists();
  if (parts.some((w) => blockedWords.has(w))) return true;
  if (parts.length < 2) return false;
  return blockedWords.has(parts.join('')) || blockedPairs.has(parts.join(' '));
}
