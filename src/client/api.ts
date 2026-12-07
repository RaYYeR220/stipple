import type {
  AtlasEntry,
  BoardRow,
  CardResponse,
  CrowdSnapshot,
  CueRequest,
  CueResponse,
  DealResponse,
  FreshGuessRequest,
  FreshResponse,
  GuessRequest,
  GuessResponse,
  ModQueue,
  PaintingResponse,
  Tier,
  TodayResponse,
} from '../shared/types';
import { devUser } from './platform';

/** A non-2xx answer. `message` is the server's `{ error }` text. */
export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  const u = devUser();
  if (u) headers['x-dev-user'] = u;
  let res: Response;
  try {
    const init: RequestInit = { method, headers };
    if (body !== undefined) init.body = JSON.stringify(body);
    res = await fetch(path, init);
  } catch {
    throw new ApiError(0, "Can't reach Stipple. Check your connection.");
  }
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = undefined;
  }
  if (!res.ok) {
    const msg = (data as { error?: unknown } | undefined)?.error;
    throw new ApiError(res.status, typeof msg === 'string' ? msg : `request failed (${res.status})`);
  }
  return data as T;
}

const dayQ = (day?: number) => (day === undefined ? '' : `?day=${day}`);

export const api = {
  today: (day?: number) => request<TodayResponse>('GET', `/api/today${dayQ(day)}`),
  card: (day?: number) => request<CardResponse>('GET', `/api/card${dayQ(day)}`),
  guess: (req: GuessRequest) => request<GuessResponse>('POST', '/api/guess', req),
  crowd: (cueId: string) => request<CrowdSnapshot>('GET', `/api/crowd/${encodeURIComponent(cueId)}`),
  deal: () => request<DealResponse>('POST', '/api/deal'),
  cue: (req: CueRequest) => request<CueResponse>('POST', '/api/cue', req),
  fresh: () => request<FreshResponse>('GET', '/api/fresh'),
  freshGuess: (req: FreshGuessRequest) => request<GuessResponse>('POST', '/api/fresh/guess', req),
  flag: (cueId: string) => request<{ flags: number; flagged: boolean }>('POST', '/api/flag', { cueId }),
  atlas: () => request<AtlasEntry[]>('GET', '/api/atlas'),
  /** Every revealed dot from past days, plus the player's own dots of `day` once they finished it. */
  painting: (day?: number) => request<PaintingResponse>('GET', `/api/painting${dayQ(day)}`),
  board: (kind: 'day' | 'givers', day?: number) =>
    request<BoardRow[]>('GET', `/api/board?kind=${kind}${day === undefined ? '' : `&day=${day}`}`),
  /** Posts the score as a comment, as the player. Only ever from the Share button. */
  share: (day: number) => request<{ ok: true }>('POST', '/api/share', { day }),
  /** Joins the subreddit. Only ever from the Join button. */
  subscribe: () => request<{ ok: true }>('POST', '/api/subscribe'),
  flair: (on: boolean) => request<{ on: boolean }>('POST', '/api/flair', { on }),
  modQueue: () => request<ModQueue>('GET', '/api/mod/queue'),
  modAction: (id: string, action: 'feature' | 'approve' | 'remove' | 'restore') =>
    request<{ ok: true }>('POST', '/api/mod/action', { id, action }),
  modHouse: (req: { hex: string; text: string; tier: Tier }) => request<{ id: string; hex: string }>('POST', '/api/mod/house', req),
};

/** Text for an error from any call, for a toast or an inline message. */
export function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 401) return 'Log in to Reddit to play.';
    if (e.status === 0) return e.message;
    return e.message.charAt(0).toUpperCase() + e.message.slice(1) + (/[.!?]$/.test(e.message) ? '' : '.');
  }
  return 'Something went wrong. Try again.';
}
