import { store } from './platform';

/**
 * Small synthesized ticks for the game (no audio files): a dot dropped, a dot locked in, the
 * crowd's patter as it lands, your dots landing in the painting. Quiet by design.
 *
 * Nothing plays before the player's first tap or key in the page (until then every call is a no-op;
 * a game opened straight onto a finished day stays silent), the context is
 * suspended while the page is hidden, and the player can mute it from the bar (remembered). The
 * feed card never makes a sound.
 */

type Kind = 'drop' | 'lock' | 'land';

let ctx: AudioContext | null = null;
let muted = store.get('sound') === 'off';
/** Nothing sounds until the player has touched or typed in this page (a gesture of their own). */
let armed = false;
const listeners = new Set<(muted: boolean) => void>();

if (typeof window !== 'undefined') {
  const arm = () => {
    armed = true;
    window.removeEventListener('pointerdown', arm, true);
    window.removeEventListener('keydown', arm, true);
  };
  window.addEventListener('pointerdown', arm, true);
  window.addEventListener('keydown', arm, true);
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) void ctx.suspend().catch(() => {});
    else if (!muted) void ctx.resume().catch(() => {});
  });
}

function audio(): AudioContext | null {
  if (!armed || muted || document.hidden) return null;
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
  return ctx;
}

/** One short tone with a fast attack and an exponential fall. */
function blip(ac: AudioContext, at: number, freq: number, dur: number, gain: number, type: OscillatorType = 'sine'): void {
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  o.frequency.exponentialRampToValueAtTime(freq * 0.82, at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(ac.destination);
  o.start(at);
  o.stop(at + dur + 0.02);
}

export const sound = {
  get muted(): boolean {
    return muted;
  },

  setMuted(m: boolean): void {
    muted = m;
    store.set('sound', m ? 'off' : 'on');
    if (m) void ctx?.suspend().catch(() => {});
    for (const fn of listeners) fn(m);
  },

  /** Follows the mute state; returns the unsubscribe. */
  watch(fn: (muted: boolean) => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },

  tick(kind: Kind): void {
    const ac = audio();
    if (!ac) return;
    const t = ac.currentTime + 0.005;
    if (kind === 'drop') blip(ac, t, 1750, 0.05, 0.035);
    else if (kind === 'lock') {
      blip(ac, t, 520, 0.09, 0.06, 'triangle');
      blip(ac, t + 0.012, 1040, 0.06, 0.018);
    } else blip(ac, t, 2300 + Math.random() * 500, 0.045, 0.02);
  },

  /** The crowd landing: a light patter spread like the stipple-in (1.2 s, after `delayMs`). */
  rain(n: number, delayMs: number): void {
    const ac = audio();
    if (!ac || n <= 0) return;
    const ticks = Math.min(22, Math.max(3, Math.round(Math.sqrt(n) * 2.5)));
    const t0 = ac.currentTime + delayMs / 1000;
    for (let k = 0; k < ticks; k++) {
      const at = t0 + (1.2 * k) / ticks + Math.random() * 0.04;
      blip(ac, at, 2600 + Math.random() * 1600, 0.03, 0.006 + Math.random() * 0.008);
    }
  },
};
