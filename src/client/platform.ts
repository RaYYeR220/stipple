import {
  context,
  getWebViewMode,
  navigateTo,
  requestExpandedMode,
  showLoginPrompt,
  showToast,
} from '@devvit/web/client';

/**
 * Everything the client asks of Reddit, with fallbacks so the same bundle runs under
 * `npm run dev:local` (no Devvit host: no context, no effects).
 */

/** True inside a Devvit web view (the host injects `globalThis.devvit`). */
export const inReddit: boolean = typeof (globalThis as { devvit?: unknown }).devvit === 'object' && context !== undefined;

const params = new URLSearchParams(location.search);

/** Local dev only: the player, from `?user=a` or `?user=t2_a` (sent as `x-dev-user`). */
export function devUser(): string | undefined {
  if (inReddit) return undefined;
  const u = params.get('user')?.trim();
  return u ? u : undefined;
}

/** The query string to carry the dev user (and day) across pages outside Reddit. */
export function devQuery(extra: Record<string, string> = {}): string {
  const q = new URLSearchParams();
  const u = devUser();
  if (u) q.set('user', u);
  const d = params.get('day');
  if (d) q.set('day', d);
  for (const [k, v] of Object.entries(extra)) q.set(k, v);
  const s = q.toString();
  return s ? `?${s}` : '';
}

export function loggedIn(): boolean {
  return inReddit ? context.userId !== undefined : devUser() !== undefined;
}

/** The day this post is for: `postData.day` on Reddit, `?day=` locally, else today. */
export function postDay(): number | undefined {
  const fromPost = inReddit ? (context.postData as { day?: unknown } | undefined)?.day : undefined;
  if (typeof fromPost === 'number' && Number.isSafeInteger(fromPost) && fromPost >= 1) return fromPost;
  const q = Number(params.get('day'));
  return Number.isSafeInteger(q) && q >= 1 ? q : undefined;
}

export function subredditName(): string | undefined {
  return inReddit ? context.subredditName : 'stipple_dev';
}

export function isExpanded(): boolean {
  if (!inReddit) return true;
  try {
    return getWebViewMode() === 'expanded';
  } catch {
    return false;
  }
}

/** Opens the game. Must run inside a click handler (a trusted gesture). */
export function openGame(e: MouseEvent, title: string): void {
  if (!inReddit) {
    location.href = `game.html${devQuery()}`;
    return;
  }
  try {
    requestExpandedMode(e, 'game', { title });
  } catch (err) {
    console.error('requestExpandedMode failed', err);
    toast("Couldn't open the game. Try again.");
  }
}

export function promptLogin(): void {
  if (inReddit) showLoginPrompt();
  else toast('Logged out. Add ?user=name to the URL to play locally.');
}

export function navigate(url: string): void {
  if (inReddit) navigateTo(url);
  else window.open(url, '_blank', 'noopener');
}

let toastEl: HTMLElement | null = null;
let toastTimer: ReturnType<typeof setTimeout> | undefined;

/** A short message: Reddit's toast in a web view, a small in-page one elsewhere. */
export function toast(text: string): void {
  if (inReddit) {
    try {
      showToast(text);
      return;
    } catch (e) {
      console.error('showToast failed', e);
    }
  }
  if (!toastEl) {
    toastEl = document.createElement('div');
    toastEl.className = 'toast';
    toastEl.setAttribute('role', 'status');
    toastEl.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastEl);
  }
  toastEl.textContent = text;
  toastEl.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl?.classList.remove('on'), 2800);
}

/** Small persistent flags (one-time hints). Storage can be blocked in a web view: then nothing persists. */
export const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(`stipple:${key}`);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      localStorage.setItem(`stipple:${key}`, value);
    } catch {
      // ignore
    }
  },
};

export const reducedMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
