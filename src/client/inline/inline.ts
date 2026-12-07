import '../styles/fonts-inline.css';
import '../styles/tokens.css';
import '../styles/inline.css';
import type { CardResponse, PaintingResponse } from '../../shared/types';
import { ApiError, api } from '../api';
import { dotCount, dotsWord, isEarlier, paintingExtra, playLabel } from '../game/text';
import { nameOfHex } from '../lib/hexName';
import { watchVisible } from '../lib/visible';
import { Painting } from '../painting/Painting';
import { pctShort } from '../painting/coverage';
import { loggedIn, navigate, openGame, postDay, promptLogin, reducedMotion } from '../platform';
import { onDayPing } from '../realtime';
import { BareField } from './bareField';

/**
 * The inline feed card: vanilla, no WebGL, taps only. Its one living object is the community
 * painting: every revealed dot from past days, each a window onto the field. Before the player
 * finishes it never shows a target or a crowd position of today; after, their five colours,
 * their score, and their own dots ringed on the painting. An earlier day's post says "this day",
 * leaves the player's late dots off the painting and links to today's post.
 */

const SLOTS = 5;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const fmt = (n: number) => n.toLocaleString('en-US');
const plural = (n: number, one: string) => `${fmt(n)} ${n === 1 ? one : `${one}s`}`;
const earlier = (): boolean => card !== null && isEarlier(card);
const easeOut = (k: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, k)), 3);

let card: CardResponse | null = null;
let paint: PaintingResponse | null = null;

function renderSlots(strip: string[] | null): void {
  $('slots').replaceChildren(
    ...Array.from({ length: SLOTS }, (_, k) => {
      const li = document.createElement('li');
      const hex = strip?.[k];
      li.className = hex ? 'slot is-filled' : 'slot';
      if (hex) {
        li.style.background = hex;
        li.setAttribute('aria-label', `Cue ${k + 1}: your dot, ${nameOfHex(hex)}`);
      } else {
        li.setAttribute('aria-label', `Cue ${k + 1}, still a mystery`);
      }
      return li;
    }),
  );
}

function wide(text: string): HTMLSpanElement {
  const s = document.createElement('span');
  s.className = 'x';
  s.textContent = text;
  return s;
}

/** Not played: the live count. Finished: the score, then the count on wide cards. */
function renderStatus(): void {
  if (!card) return;
  const el = $('status');
  const past = earlier();
  const count = dotCount(card.dots, past);
  if (card.mine) {
    const score = document.createElement('span');
    score.className = 'score';
    const b = document.createElement('b');
    b.className = 'display';
    b.textContent = fmt(card.mine.total);
    score.append(b, ' / 500');
    el.replaceChildren(score, wide(` · ${count}`));
    return;
  }
  const text = document.createElement('span');
  if (card.dots > 0) {
    const b = document.createElement('b');
    b.textContent = fmt(card.dots);
    text.append(b, ` ${dotsWord(card.dots, past)}`);
  } else {
    text.textContent = count;
  }
  // The live dot pulses only while the day is open: an earlier day's count no longer moves.
  if (past) {
    el.replaceChildren(text);
  } else {
    const live = document.createElement('i');
    live.className = 'live';
    live.setAttribute('aria-hidden', 'true');
    el.replaceChildren(live, text);
  }
  if (card.streak > 0) el.append(wide(` · ${fmt(card.streak)}-day streak`));
}

/** The numeral under the painting: coverage (counting up with the entrance), or day 1's line. */
function renderNum(k = 1): void {
  const b = $('cov');
  const l = $('covl');
  if (!paint || !card) return;
  if (paint.days === 0) {
    if (earlier()) {
      b.textContent = '';
      l.textContent = 'The painting fills in as each day ends';
      return;
    }
    b.textContent = card.day === 1 ? 'Day 1' : '';
    l.textContent = card.day === 1 ? 'the painting starts with today’s dots' : 'The painting starts with today’s dots';
    return;
  }
  const text = pctShort(k >= 1 ? paint.coverage : paint.coverage * easeOut(k));
  if (b.textContent !== text) b.textContent = text;
  if (l.dataset.set !== '1') {
    l.dataset.set = '1';
    l.replaceChildren('of the field painted', wide(paintingExtra(paint, card.mine !== null, earlier())));
  }
}

function render(c: CardResponse): void {
  card = c;
  $('day').textContent = `#${c.day} · ${c.label}`;
  // The accent is the last revealed target: yesterday's fifth cue.
  const last = c.yesterday?.cues.at(-1)?.hex;
  if (last) document.documentElement.style.setProperty('--accent', last);
  renderSlots(c.mine?.strip ?? null);
  renderStatus();
  renderNum();
  const play = $<HTMLButtonElement>('play');
  play.disabled = false;
  play.textContent = playLabel(c.mine !== null, isEarlier(c));
  document.body.classList.toggle('is-done', c.mine !== null);
  if (isEarlier(c)) $('slots').setAttribute('aria-label', 'This day’s five cues');
  const link = $<HTMLButtonElement>('to-today');
  link.hidden = !(isEarlier(c) && c.todayPostUrl);
}

/**
 * The art: the painting once it has dots, the bare field before (or if it can't load). On an
 * earlier day the player's dots are not ringed: dots placed after a day never join the painting.
 */
function mountArt(p: PaintingResponse | null, past: boolean): void {
  const art = $('art');
  if (!p || p.days === 0 || p.points.length === 0) {
    new BareField(art, reducedMotion);
    art.setAttribute('aria-label', 'The colour field: hue left to right, light to dark top to bottom');
    return;
  }
  const painting = new Painting(art, { reduced: reducedMotion, onProgress: (k) => renderNum(k) });
  const mine = past ? null : p.mine;
  painting.setPoints(p.points, mine ?? []);
  painting.setMine(mine);
  art.setAttribute('aria-label', `The community painting: ${plural(p.dots, 'dot')} from ${plural(p.days, 'day')}, ${pctShort(p.coverage)} of the field`);
}

async function load(): Promise<void> {
  const day = postDay();
  const paintReq = api.painting(day).catch(() => null);
  try {
    const c = await api.card(day);
    render(c);
    onDayPing(c.day, (p) => {
      if (!card || p.day !== card.day || p.dots <= card.dots) return;
      card = { ...card, dots: p.dots };
      renderStatus();
    });
  } catch (e) {
    $('status').textContent =
      e instanceof ApiError && e.status === 404 ? 'Today’s palette is on its way.' : 'Couldn’t load today’s palette. Tap to retry.';
    const play = $<HTMLButtonElement>('play');
    play.disabled = false;
    play.textContent = 'Retry';
    play.dataset.retry = '1';
  }
  if (!$('art').childElementCount) {
    paint = await paintReq;
    mountArt(paint, earlier());
    renderNum(reducedMotion() ? 1 : 0);
  }
}

$('play').addEventListener('click', (e) => {
  const btn = e.currentTarget as HTMLButtonElement;
  if (btn.dataset.retry) {
    delete btn.dataset.retry;
    btn.disabled = true;
    $('status').textContent = ' ';
    void load();
    return;
  }
  if (!loggedIn()) {
    promptLogin();
    return;
  }
  openGame(e, card ? `Stipple #${card.day}` : 'Stipple');
});

$('to-today').addEventListener('click', () => {
  if (card?.todayPostUrl) navigate(card.todayPostUrl);
});

// The live dot's pulse is idle motion too: only while the card is on screen.
watchVisible($('card'), (on) => document.body.classList.toggle('is-offscreen', !on));
renderSlots(null);
void load();
