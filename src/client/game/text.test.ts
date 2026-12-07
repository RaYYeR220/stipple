import { describe, expect, it } from 'vitest';
import { FIRST_DOTS, creditText, cueDraftProblem, cueReason, dayStanding, matchCaption, resultLine, splitCaption, standing, streakText } from './text';

describe('reveal copy', () => {
  it('words the reveal caption', () => {
    expect(matchCaption(94, 81, 40, "today's players")).toBe("94% match · closer than 81% of today's players");
  });

  it('is honest about small crowds', () => {
    expect(standing(null, 0, "today's players")).toBeNull();
    expect(standing(50, 2, "today's players")).toBeNull();
    expect(matchCaption(79, null, 0, "today's players")).toBe('79% match');
    expect(FIRST_DOTS).toBe("You're one of the first dots on this cue");
    expect(standing(0, 10, 'players')).toBe('the crowd was closer on this one');
    expect(standing(100, 10, "today's players")).toBe("closer than all of today's players so far");
  });

  it('names a crowd split with shares that add to 100', () => {
    expect(
      splitCaption({ shares: [0.524, 0.476], centres: [{ x: 0, y: 0 }, { x: 0.5, y: 0.5 }], names: ['sea green', 'deep blue'] }),
    ).toBe('The crowd split — 52% went sea green, 48% went deep blue');
    expect(splitCaption({ shares: [0.505, 0.495], centres: [{ x: 0, y: 0 }, { x: 0.5, y: 0.5 }], names: ['a', 'b'] })).toBe(
      'The crowd split — 51% went a, 49% went b',
    );
  });
});

describe('result copy', () => {
  it('credits community and house cues', () => {
    expect(creditText({ source: 'community', author: { name: 'maple_moth' } })).toBe('cue by u/maple_moth');
    expect(creditText({ source: 'house' })).toBe('house cue');
  });

  it('describes the day standing and streak', () => {
    expect(dayStanding(null)).toBe("You're one of the first to finish today");
    expect(dayStanding(81)).toBe("Better than 81% of today's players");
    expect(streakText(1)).toBe('1-day streak');
    expect(streakText(12)).toBe('12-day streak');
    expect(streakText(0)).toBe('Streak starts today');
  });

  it('words the result line honestly', () => {
    expect(resultLine(81, 300)).toBe('closer than 81% of today’s players');
    expect(resultLine(null, 300)).toBe('one of the first to finish today');
    expect(resultLine(100, 480)).toBe('closer than everyone today so far');
    // nobody did worse: warm copy keyed to the score, never a ranking
    expect(resultLine(0, 430)).toBe('a sharp eye today');
    expect(resultLine(0, 400)).toBe('a sharp eye today');
    expect(resultLine(0, 310)).toBe('a solid read');
    expect(resultLine(0, 250)).toBe('a solid read');
    expect(resultLine(0, 59)).toBe('a hard set — tomorrow’s five are new');
  });
});

describe('cue giving copy', () => {
  it('maps every refusal reason', () => {
    for (const r of ['dictionary', 'colour-word', 'blocked', 'limit', 'expired', 'length'] as const) {
      expect(cueReason(r).length).toBeGreaterThan(10);
    }
  });

  it('checks a draft before sending', () => {
    expect(cueDraftProblem('')).toBe('Type one or two words.');
    expect(cueDraftProblem('old denim')).toBeNull();
    expect(cueDraftProblem('  old   denim ')).toBeNull();
    expect(cueDraftProblem('one two three')).toBe('One or two words only.');
    expect(cueDraftProblem('a'.repeat(25))).toBe('Keep it to 24 letters at most.');
    expect(cueDraftProblem('b4nana')).toBe('Letters only, please.');
  });
});
