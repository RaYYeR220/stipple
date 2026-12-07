/** A slot's match as a coloured square: no colours of the cue, no positions, so a shared score gives nothing away. */
export const band = (m: number): string => (m >= 90 ? '🟩' : m >= 70 ? '🟨' : m >= 40 ? '🟧' : '🟥');

/** Exactly what Share posts, as the player, in reply to the day's pinned comment. */
export function shareText(n: number, total: number, matches: number[]): string {
  return `Stipple #${n} · ${total}/500\n${matches.map(band).join('')}`;
}
