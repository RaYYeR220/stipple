import '../styles/fonts-inline.css';
import '../styles/tokens.css';
import '../styles/inline.css';
import type { CardResponse } from '../../shared/types';
import { ApiError, api } from '../api';
import { renderFieldCPU } from '../field/renderCPU';
import { loggedIn, openGame, postDay, promptLogin } from '../platform';
import { onDayPing } from '../realtime';

/**
 * The inline feed card: vanilla, no WebGL, taps only. Before the player finishes it shows the bare
 * field, five mystery slots and live counts (never a target or a crowd position); after, their own
 * five colours and score.
 */

const SLOTS = 5;
const FIELD_W = 192;
const FIELD_H = 96;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const fmt = (n: number) => n.toLocaleString('en-US');
const plural = (n: number, one: string) => `${fmt(n)} ${n === 1 ? one : `${one}s`}`;

/** The bare field, two periods wide, panning slowly (paused when hidden or with reduced motion). */
function mountField(): void {
  const one = renderFieldCPU(document.createElement('canvas'), FIELD_W, FIELD_H);
  const two = document.createElement('canvas');
  two.width = FIELD_W * 2;
  two.height = FIELD_H;
  const ctx = two.getContext('2d');
  if (ctx) {
    ctx.drawImage(one, 0, 0);
    ctx.drawImage(one, FIELD_W, 0);
  }
  two.className = 'pan-strip';
  const pan = $('pan');
  pan.appendChild(two);
  document.addEventListener('visibilitychange', () => {
    pan.classList.toggle('is-paused', document.hidden);
  });
}

function renderSlots(strip: string[] | null): void {
  const ol = $('slots');
  ol.replaceChildren(
    ...Array.from({ length: SLOTS }, (_, k) => {
      const li = document.createElement('li');
      const hex = strip?.[k];
      li.className = hex ? 'slot is-filled' : 'slot';
      if (hex) {
        li.style.background = hex;
        li.setAttribute('aria-label', `Cue ${k + 1}: your colour ${hex}`);
      } else {
        li.textContent = String(k + 1);
        li.setAttribute('aria-label', `Cue ${k + 1}, still a mystery`);
      }
      return li;
    }),
  );
}

let card: CardResponse | null = null;

function line(...parts: (string | Node)[]): HTMLSpanElement {
  const el = document.createElement('span');
  el.className = 'line';
  el.append(...parts);
  return el;
}

/** Not played: the live count (and streak). Finished: the score over the count. */
function renderStatus(): void {
  if (!card) return;
  const count = card.dots > 0 ? `${plural(card.dots, 'dot')} today` : 'Be the first dot today';
  const lines: HTMLSpanElement[] = [];
  if (card.mine) {
    const b = document.createElement('b');
    b.textContent = fmt(card.mine.total);
    lines.push(line(b, ' / 500'), line(count));
  } else {
    lines.push(line(card.streak > 0 ? `${count} · ${fmt(card.streak)}-day streak` : count));
  }
  $('status').replaceChildren(...lines);
}

function render(c: CardResponse): void {
  card = c;
  $('day').textContent = `#${c.day} · ${c.label}`;
  renderSlots(c.mine?.strip ?? null);
  renderStatus();
  const play = $<HTMLButtonElement>('play');
  play.disabled = false;
  play.textContent = c.mine ? 'See the crowd' : 'Play';
  document.body.classList.toggle('is-done', c.mine !== null);
}

async function load(): Promise<void> {
  try {
    const c = await api.card(postDay());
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
}

$('play').addEventListener('click', (e) => {
  const btn = e.currentTarget as HTMLButtonElement;
  if (btn.dataset.retry) {
    delete btn.dataset.retry;
    btn.disabled = true;
    $('status').textContent = ' ';
    void load();
    return;
  }
  if (!loggedIn()) {
    promptLogin();
    return;
  }
  openGame(e, card ? `Stipple #${card.day}` : 'Stipple');
});

mountField();
renderSlots(null);
void load();
