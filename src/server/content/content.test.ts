import { describe, expect, it } from 'vitest';
import { hexToOklab } from '../../shared/colour';
import { fieldLab, nearestFieldPoint } from '../../shared/field';
import { deltaE } from '../../shared/score';
import { bank } from './bank';
import { COLOUR_WORDS } from './bans';
import { isDictionaryWord, validateCueText } from './dictionary';

const hueOf = (x: number) => (((x % 1) + 1) % 1) * 360;

describe('house cue bank', () => {
  it('has at least 160 cues and at least 40 per tier', () => {
    expect(bank.length).toBeGreaterThanOrEqual(160);
    for (const tier of [1, 2, 3] as const) {
      expect(bank.filter((c) => c.tier === tier).length).toBeGreaterThanOrEqual(40);
    }
  });

  it('has unique texts and stable slug ids', () => {
    expect(new Set(bank.map((c) => c.text)).size).toBe(bank.length);
    expect(new Set(bank.map((c) => c.id)).size).toBe(bank.length);
    for (const c of bank) expect(c.id).toBe(c.text.replace(/ /g, '-'));
  });

  it('uses no colour words', () => {
    for (const c of bank) {
      for (const token of c.text.split(' ')) expect(COLOUR_WORDS.has(token), c.text).toBe(false);
    }
  });

  it('only uses cue text a player could write', () => {
    for (const c of bank) {
      expect(c.text).toMatch(/^[a-z]+( [a-z]+)?$/);
      expect(c.text.length).toBeLessThanOrEqual(24);
      expect(validateCueText(c.text), c.text).toEqual({ ok: true, norm: c.text });
    }
  });

  it('stores well-formed targets', () => {
    for (const c of bank) {
      expect(c.hex).toMatch(/^#[0-9a-f]{6}$/);
      expect([1, 2, 3]).toContain(c.tier);
      expect(c.pt.x).toBeGreaterThanOrEqual(0);
      expect(c.pt.x).toBeLessThan(1);
      expect(c.pt.y).toBeGreaterThanOrEqual(0);
      expect(c.pt.y).toBeLessThanOrEqual(1);
    }
  });

  it('keeps every target on the field (no greys)', () => {
    for (const c of bank) {
      expect(deltaE(c.pt, nearestFieldPoint(c.hex)), c.text).toBeLessThanOrEqual(0.06);
      const want = hexToOklab(c.hex);
      const got = fieldLab(c.pt);
      const fit = Math.hypot(want[0] - got[0], want[1] - got[1], want[2] - got[2]);
      expect(fit, c.text).toBeLessThanOrEqual(0.06);
    }
  });

  it('spreads targets around the hue wheel', () => {
    const cap = Math.floor(0.15 * bank.length);
    for (let start = 0; start < 360; start += 5) {
      const inBand = bank.filter((c) => (hueOf(c.pt.x) - start + 360) % 360 < 30).length;
      expect(inBand, `hues ${start}-${start + 30}`).toBeLessThanOrEqual(cap);
    }
  });

  it('spreads targets from pale to deep', () => {
    const third = (lo: number, hi: number) => bank.filter((c) => c.pt.y >= lo && c.pt.y < hi).length;
    for (const [lo, hi] of [[0, 1 / 3], [1 / 3, 2 / 3], [2 / 3, 1.01]] as const) {
      expect(third(lo, hi), `y ${lo.toFixed(2)}-${hi.toFixed(2)}`).toBeGreaterThanOrEqual(0.15 * bank.length);
    }
  });

  it('has no near-duplicate targets within a tier', () => {
    for (let i = 0; i < bank.length; i++) {
      for (let j = i + 1; j < bank.length; j++) {
        const a = bank[i]!;
        const b = bank[j]!;
        if (a.tier !== b.tier) continue;
        expect(deltaE(a.pt, b.pt), `${a.text} vs ${b.text}`).toBeGreaterThanOrEqual(0.03);
      }
    }
  });
});

describe('safe cue dictionary', () => {
  it('normalises case and spacing', () => {
    expect(validateCueText('Old  Denim')).toEqual({ ok: true, norm: 'old denim' });
    expect(validateCueText('  banana ')).toEqual({ ok: true, norm: 'banana' });
  });

  it('rejects colour words, including derived forms', () => {
    expect(validateCueText('navy')).toEqual({ ok: false, reason: 'colour-word' });
    expect(validateCueText('reddish')).toEqual({ ok: false, reason: 'colour-word' });
    expect(validateCueText('old Turquoise')).toEqual({ ok: false, reason: 'colour-word' });
  });

  it('rejects words outside the dictionary', () => {
    expect(validateCueText('qzxv')).toEqual({ ok: false, reason: 'dictionary' });
    expect(validateCueText('old qzxv')).toEqual({ ok: false, reason: 'dictionary' });
    expect(validateCueText('egg-yolk')).toEqual({ ok: false, reason: 'dictionary' });
  });

  it('enforces one or two words and 24 characters', () => {
    expect(validateCueText('a b c')).toEqual({ ok: false, reason: 'length' });
    expect(validateCueText('   ')).toEqual({ ok: false, reason: 'length' });
    expect(validateCueText('extraordinary misunderstanding')).toEqual({ ok: false, reason: 'length' });
  });

  it('blocks offensive words and innocent words that pair badly', () => {
    expect(validateCueText('sexy')).toEqual({ ok: false, reason: 'blocked' });
    expect(validateCueText('camel toe')).toEqual({ ok: false, reason: 'blocked' });
    expect(validateCueText('tea bagging')).toEqual({ ok: false, reason: 'blocked' });
    expect(validateCueText('pen is')).toEqual({ ok: false, reason: 'blocked' });
    expect(validateCueText('tea bag')).toEqual({ ok: true, norm: 'tea bag' });
    expect(validateCueText('wristwatch')).toEqual({ ok: true, norm: 'wristwatch' });
  });

  it('knows common words and leaves out colour words', () => {
    for (const w of ['old', 'denim', 'sea', 'glass', 'egg', 'yolk', 'school', 'bus', 'moss', 'rust']) {
      expect(isDictionaryWord(w), w).toBe(true);
    }
    expect(isDictionaryWord('navy')).toBe(false);
    expect(isDictionaryWord('qzxv')).toBe(false);
    expect(isDictionaryWord('sexy')).toBe(false);
  });
});
