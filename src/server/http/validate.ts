import type { CueRequest, FreshGuessRequest, GuessRequest, Tier } from '../../shared/types';
import { HttpError } from '../game/errors';
import type { ModActionName } from '../game/mod';

/**
 * Body shape checks for the HTTP layer: exact keys, right types, else 400. Ranges and meaning
 * (slot bounds, y in 0..1, cue text rules) stay with the services.
 */

type Kind = 'string' | 'number' | 'boolean';
type Shape = Record<string, Kind>;

const MAX_ID = 100;

function exact<S extends Shape>(body: unknown, shape: S, what: string): { [K in keyof S]: S[K] extends 'string' ? string : S[K] extends 'number' ? number : boolean } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new HttpError(400, `expected ${what}`);
  const o = body as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!(k in shape)) throw new HttpError(400, `unexpected field ${k}`);
  for (const [k, kind] of Object.entries(shape)) {
    const v = o[k];
    if (kind === 'number' ? typeof v !== 'number' || !Number.isFinite(v) : typeof v !== kind) throw new HttpError(400, `${k} must be a ${kind}`);
  }
  return o as never;
}

function id(v: string, name: string): string {
  if (v === '' || v.length > MAX_ID) throw new HttpError(400, `${name} must be 1..${MAX_ID} chars`);
  return v;
}

export const guessBody = (b: unknown): GuessRequest => exact(b, { day: 'number', slot: 'number', x: 'number', y: 'number' }, '{ day, slot, x, y }');

export const cueBody = (b: unknown): CueRequest => exact(b, { token: 'string', text: 'string' }, '{ token, text }');

export function freshGuessBody(b: unknown): FreshGuessRequest {
  const r = exact(b, { cueId: 'string', x: 'number', y: 'number' }, '{ cueId, x, y }');
  id(r.cueId, 'cueId');
  return r;
}

export const flagBody = (b: unknown): string => id(exact(b, { cueId: 'string' }, '{ cueId }').cueId, 'cueId');

export const dayBody = (b: unknown): number => exact(b, { day: 'number' }, '{ day }').day;

export const flairBody = (b: unknown): boolean => exact(b, { on: 'boolean' }, '{ on }').on;

export function modActionBody(b: unknown): { id: string; action: ModActionName } {
  const r = exact(b, { id: 'string', action: 'string' }, '{ id, action }');
  if (!['feature', 'approve', 'remove', 'restore'].includes(r.action)) throw new HttpError(400, 'action must be feature, approve, remove or restore');
  return { id: id(r.id, 'id'), action: r.action as ModActionName };
}

export function modHouseBody(b: unknown): { hex: string; text: string; tier: Tier } {
  const r = exact(b, { hex: 'string', text: 'string', tier: 'number' }, '{ hex, text, tier }');
  if (r.tier !== 1 && r.tier !== 2 && r.tier !== 3) throw new HttpError(400, 'tier must be 1, 2 or 3');
  return { hex: r.hex, text: r.text, tier: r.tier };
}

/** No body, or `{}`. */
export function emptyBody(b: unknown): void {
  if (b === undefined) return;
  exact(b, {}, 'no body');
}

/**
 * Devvit's onPostDelete payload: only `postId` is read (its other fields are the platform's).
 * A bare id gets its `t3_` prefix, so a deletion is never missed over the id format.
 */
export function postDeleteBody(b: unknown): string {
  if (typeof b !== 'object' || b === null || Array.isArray(b)) throw new HttpError(400, 'expected { postId }');
  const { postId } = b as Record<string, unknown>;
  if (typeof postId !== 'string' || postId === '' || postId.length > MAX_ID) throw new HttpError(400, 'postId must be a post id');
  return postId.startsWith('t3_') ? postId : `t3_${postId}`;
}

/** Optional positive integer query parameter. */
export function dayQuery(v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  if (!/^[1-9]\d{0,8}$/.test(v)) throw new HttpError(400, 'day must be a positive integer');
  return Number(v);
}

export function boardKind(v: string | undefined): 'day' | 'givers' {
  if (v === undefined || v === 'day') return 'day';
  if (v === 'givers') return 'givers';
  throw new HttpError(400, 'kind must be day or givers');
}

export const idParam = (v: string): string => id(v, 'id');
