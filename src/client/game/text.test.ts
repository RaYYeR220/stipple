import { describe, expect, it } from 'vitest';
import {
  EARLIER_NOTE,
  EARLIER_RESULT_NOTE,
  FIRST_DOTS,
  creditText,
  cueDraftProblem,
  cueReason,
  dayBoard,
  dayStanding,
  dotCount,
  dotsWord,
  isEarlier,
  matchCaption,
  paintingExtra,
  playLabel,
  playersScope,
  resultLine,
  splitCaption,
  standing,
  streakText,
} from './text';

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

describe('an earlier day never speaks of today', () => {
  it('knows an earlier day from today', () => {
    expect(isEarlier({ day: 3, today: 3 })).toBe(false);
    expect(isEarlier({ day: 2, today: 3 })).toBe(true);
  });

  it('words the card for today and for an earlier day', () => {
    expect(playLabel(false, false)).toBe('Play today’s five');
    expect(playLabel(false, true)).toBe('Play this day’s five');
    expect(playLabel(true, false)).toBe('See the crowd');
    expect(playLabel(true, true)).toBe('See the crowd');
    expect(dotCount(12, false)).toBe('12 dots today');
    expect(dotCount(1, false)).toBe('1 dot today');
    expect(dotCount(0, false)).toBe('Be the first dot today');
    expect(dotCount(1_204, true)).toBe('1,204 dots on this day');
    expect(dotCount(0, true)).toBe('No dots on this day');
    expect(dotsWord(1, true)).toBe('dot on this day');
  });

  it('promises the painting only for today', () => {
    const p = { dots: 40, days: 2 };
    expect(paintingExtra(p, true, false)).toBe(' · your dots join it at 00:00 UTC');
    expect(paintingExtra(p, true, true)).toBe(' · 40 dots over 2 days');
    expect(paintingExtra(p, false, true)).toBe(' · 40 dots over 2 days');
    expect(paintingExtra({ dots: 1, days: 1 }, false, false)).toBe(' · 1 dot over 1 day');
  });

  it('ranks against the day the post is for', () => {
    expect(playersScope(false)).toBe("today's players");
    expect(playersScope(true)).toBe("this day's players");
    expect(matchCaption(94, 81, 40, playersScope(true))).toBe("94% match · closer than 81% of this day's players");
    expect(standing(100, 10, playersScope(true), true)).toBe("closer than all of this day's players");
    expect(standing(100, 10, playersScope(false))).toBe("closer than all of today's players so far");
    expect(dayBoard(false)).toEqual({ label: 'Today', empty: 'No finished palettes yet today. Be the first.' });
    expect(dayBoard(true)).toEqual({ label: 'This day', empty: 'Nobody finished this palette on its day.' });
  });

  it('words the result of an earlier day without today or tomorrow', () => {
    const lines = [
      resultLine(81, 300, true),
      resultLine(null, 300, true),
      resultLine(100, 480, true),
      resultLine(0, 430, true),
      resultLine(0, 310, true),
      resultLine(0, 59, true),
      streakText(0, true),
    ];
    expect(lines).toEqual([
      'closer than 81% of this day’s players',
      'too few finished on this day to compare',
      'closer than everyone who finished on this day',
      'a sharp eye',
      'a solid read',
      'a hard set',
      'Play today’s palette to start a streak',
    ]);
    for (const l of lines.slice(0, -1)) expect(l).not.toMatch(/today|tomorrow/i);
    expect(streakText(4, true)).toBe('4-day streak');
  });

  it('says plainly what an earlier day’s dots count for, and promises nothing more', () => {
    expect(EARLIER_NOTE).toBe('This is an earlier day — your dots count for you, not for this day’s crowd.');
    for (const n of [EARLIER_NOTE, EARLIER_RESULT_NOTE]) expect(n).not.toMatch(/join|00:00|painting|today/i);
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
