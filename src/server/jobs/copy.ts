import type { CueRec } from '../store/repo';

export const HOW_TO = 'Five cues, one colour field. Drop a dot where each word lives, then see where everyone else put theirs.';
export const STICKY_TEXT = "How did you read today's cues? Share your palette here, and argue about the splits.";

export const dailyTitle = (n: number, label: string): string => `Stipple #${n} · ${label}`;

/** Markdown body for clients that can't run the app. Cue words aren't spoilers: the colours are the secret. */
export function dailyFallback(cues: Pick<CueRec, 'text' | 'source' | 'authorName'>[]): string {
  const lines = cues.map((c, i) => `${i + 1}. ${c.text} — ${c.source === 'community' && c.authorName ? `cue by u/${c.authorName}` : 'house cue'}`);
  return `${HOW_TO}\n\n${lines.join('\n')}`.slice(0, 1500);
}
