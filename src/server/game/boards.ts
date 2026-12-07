import { dayIndex, isoWeek } from '../../shared/day';
import type { BoardRow } from '../../shared/types';
import type { Deps } from '../ports';
import { keys } from '../store/keys';
import { getMeta } from '../store/repo';
import { avatarFor, nameOf } from './avatars';
import { HttpError } from './errors';

export const BOARD_TOP = 10;

async function row(deps: Deps, uid: string, rank: number, value: number, you: boolean): Promise<BoardRow> {
  const r: BoardRow = { rank, name: await nameOf(deps, uid), value };
  const url = await avatarFor(deps, uid, undefined);
  if (url !== undefined) r.avatarUrl = url;
  if (you) r.you = true;
  return r;
}

/**
 * GET /api/board. `day`: the day's totals (default today); `givers`: cuegiver points for this ISO week.
 * Top 10, plus the viewer's own row when they are outside it.
 */
export async function board(deps: Deps, kind: 'day' | 'givers', n?: number): Promise<BoardRow[]> {
  let key: string;
  if (kind === 'day') {
    let day = n;
    if (day === undefined) {
      const { epoch } = await getMeta(deps.kv);
      if (epoch === undefined) throw new HttpError(404, 'no palette yet');
      day = dayIndex(epoch, deps.now());
    }
    if (!Number.isSafeInteger(day) || day < 1) throw new HttpError(400, 'bad day');
    key = keys.board(day);
  } else if (kind === 'givers') {
    key = keys.weekBoard(isoWeek(deps.now()));
  } else {
    throw new HttpError(400, 'kind must be day or givers');
  }
  const uid = deps.ctx().userId;
  const top = await deps.kv.zRange(key, 0, BOARD_TOP - 1, { by: 'rank', reverse: true });
  const rows: BoardRow[] = [];
  for (const [i, m] of top.entries()) rows.push(await row(deps, m.member, i + 1, m.score, m.member === uid));
  if (uid !== undefined && !top.some((m) => m.member === uid)) {
    const [score, asc, size] = await Promise.all([deps.kv.zScore(key, uid), deps.kv.zRank(key, uid), deps.kv.zCard(key)]);
    if (score !== undefined && asc !== undefined) rows.push(await row(deps, uid, size - asc, score, true));
  }
  return rows;
}
