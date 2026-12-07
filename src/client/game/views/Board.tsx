import { useEffect, useState } from 'react';
import type { BoardRow } from '../../../shared/types';
import { api, errorText } from '../../api';
import { fmt } from '../text';

type Kind = 'day' | 'givers';

const TABS: { kind: Kind; label: string; empty: string; unit: string }[] = [
  { kind: 'day', label: 'Today', empty: 'No finished palettes yet today. Be the first.', unit: '/ 500' },
  {
    kind: 'givers',
    label: 'Cuegivers this week',
    empty: 'No cuegiver points yet this week. They come from your cues being read in a daily palette.',
    unit: 'pts',
  },
];

/** Leaderboards: the day's totals and this week's cuegivers. */
export function Board({ day }: { day: number }) {
  const [kind, setKind] = useState<Kind>('day');
  const [rows, setRows] = useState<Partial<Record<Kind, BoardRow[]>>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api
      .board(kind, kind === 'day' ? day : undefined)
      .then((r) => {
        if (live) setRows((old) => ({ ...old, [kind]: r }));
      })
      .catch((e: unknown) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [kind, day]);

  const tab = TABS.find((t) => t.kind === kind) ?? TABS[0]!;
  const list = rows[kind];

  return (
    <div className="board">
      <div className="tabs" role="tablist" aria-label="Leaderboards">
        {TABS.map((t) => (
          <button
            key={t.kind}
            type="button"
            role="tab"
            id={`tab-${t.kind}`}
            aria-selected={kind === t.kind}
            aria-controls="board-panel"
            className={`tab${kind === t.kind ? ' is-sel' : ''}`}
            onClick={() => {
              setError(null);
              setKind(t.kind);
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div id="board-panel" role="tabpanel" aria-labelledby={`tab-${kind}`} className="board-panel">
        {error ? (
          <p className="error">{error}</p>
        ) : !list ? (
          <div className="loading" aria-busy="true" />
        ) : list.length === 0 ? (
          <p className="empty">{tab.empty}</p>
        ) : (
          <ol className="rows">
            {list.map((r) => (
              <li key={`${r.rank}-${r.name}`} className={`row${r.you ? ' is-you' : ''}`}>
                <span className="row-rank display">{r.rank}</span>
                {r.avatarUrl ? (
                  <img className="avatar" src={r.avatarUrl} alt="" width={24} height={24} />
                ) : (
                  <span className="avatar is-initial" aria-hidden="true">
                    {r.name.charAt(0).toUpperCase()}
                  </span>
                )}
                <span className="row-name">
                  u/{r.name}
                  {r.you ? <span className="row-you"> · you</span> : null}
                </span>
                <span className="row-value">
                  <span className="display">{fmt(r.value)}</span> <span className="row-unit">{tab.unit}</span>
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
