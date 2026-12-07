import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fieldHex } from '../../../shared/field';
import { nameColour } from '../../../shared/namer';
import type { SlotResult, TodayResponse } from '../../../shared/types';
import { ApiError, api, errorText } from '../../api';
import type { CrowdLayer } from '../../field/Crowd';
import { Field } from '../../field/Field';
import { store, subredditName, toast } from '../../platform';
import type { View } from '../App';
import { dayStanding, streakText } from '../text';

/** The day's end state: total, standing, the palette (targets over yours) and what to do next. */
export function Result({ today, go }: { today: TodayResponse; go: (v: View) => void }) {
  const results = today.results.filter((r): r is SlotResult => r !== null);
  const total = today.total ?? results.reduce((s, r) => s + r.match, 0);
  const [sel, setSel] = useState(0);
  const [share, setShare] = useState<'idle' | 'busy' | 'done' | 'closed'>(() => (store.get(`shared:${today.day}`) ? 'done' : 'idle'));
  const [joined, setJoined] = useState(() => store.get('joined') === '1');
  const [joining, setJoining] = useState(false);
  const [flair, setFlair] = useState(() => store.get('flair') === '1');
  const layer = useRef<CrowdLayer | null>(null);

  const pairList = useMemo(() => today.results.flatMap((r) => (r ? [{ you: r.guess, target: r.target }] : [])), [today]);
  const pairs = useCallback(
    (l: CrowdLayer | null) => {
      layer.current = l;
      l?.setPairs(pairList);
    },
    [pairList],
  );
  useEffect(() => {
    layer.current?.setPairs(pairList);
  }, [pairList]);

  const onShare = async () => {
    setShare('busy');
    try {
      await api.share(today.day);
      store.set(`shared:${today.day}`, '1');
      setShare('done');
      toast('Your palette is in the comments.');
    } catch (e) {
      // 409: the server won't take this share now (already shared, or the thread isn't up yet).
      // Its own message says which; the button stays off for this visit without claiming either.
      if (e instanceof ApiError && e.status === 409) {
        setShare('closed');
        toast(errorText(e));
      } else {
        setShare('idle');
        toast(errorText(e));
      }
    }
  };

  const onJoin = async () => {
    setJoining(true);
    try {
      await api.subscribe();
      store.set('joined', '1');
      setJoined(true);
      toast(`Joined r/${subredditName() ?? 'this subreddit'}.`);
    } catch (e) {
      toast(errorText(e));
    } finally {
      setJoining(false);
    }
  };

  const onFlair = async (on: boolean) => {
    setFlair(on);
    try {
      await api.flair(on);
      store.set('flair', on ? '1' : '0');
      toast(on ? 'Your streak now shows as user flair.' : 'Streak flair off.');
    } catch (e) {
      setFlair(!on);
      toast(errorText(e));
    }
  };

  const cur = results[sel];
  const curCue = today.cues[sel];
  const sub = subredditName();

  return (
    <div className="result">
      <div className="result-field">
        <Field label="Today's targets and your dots on the colour field" onLayer={pairs} />
      </div>

      <div className="result-body">
        <div className="total" aria-live="polite">
          <span className="total-num">{total}</span>
          <span className="total-of">/ 500</span>
          <span className="sr-only"> points today</span>
        </div>
        <p className="standing">{dayStanding(today.percentile)}</p>
        <p className="streak">{streakText(today.streak)}</p>

        <div className="palette" role="group" aria-label="Targets on top, your dots below">
          {results.map((r, k) => {
            const cue = today.cues[k];
            const mine = r.guess ? nameColour(r.guess) : 'your own cue';
            return (
              <button
                key={r.cueId}
                type="button"
                className={`pal-col${sel === k ? ' is-sel' : ''}`}
                aria-pressed={sel === k}
                aria-label={`${cue?.text ?? ''}: target ${nameColour(r.target)}, yours ${mine}, ${r.match} points`}
                onClick={() => setSel(k)}
              >
                <span className="pal-sw pal-t" style={{ background: fieldHex(r.target) }} />
                {r.guess ? (
                  <span className="pal-sw pal-y" style={{ background: fieldHex(r.guess) }} />
                ) : (
                  <span className="pal-sw pal-y is-own">yours</span>
                )}
                <span className="pal-word">{cue?.text}</span>
                <span className="pal-pts">{r.match}</span>
              </button>
            );
          })}
        </div>
        {cur && curCue ? (
          <p className="pal-names">
            <b>{curCue.text}</b> · target {nameColour(cur.target)} · {cur.guess ? `yours ${nameColour(cur.guess)}` : 'your own cue'}
          </p>
        ) : null}

        <div className="actions">
          <button type="button" className="btn btn-primary btn-block" onClick={() => go('give')}>
            Leave a cue for tomorrow
          </button>
          <button type="button" className="btn btn-secondary btn-block" disabled={share !== 'idle'} onClick={() => void onShare()}>
            {share === 'done' ? 'Shared to comments' : share === 'busy' ? 'Sharing…' : 'Share to comments'}
          </button>
          {!joined && sub ? (
            <button type="button" className="btn btn-quiet btn-small join" disabled={joining} onClick={() => void onJoin()}>
              Join r/{sub}
            </button>
          ) : null}
        </div>

        <nav className="links" aria-label="More">
          <button type="button" className="btn btn-quiet" onClick={() => go('fresh')}>
            Fresh cues
          </button>
          <button type="button" className="btn btn-quiet" onClick={() => go('atlas')}>
            Atlas
          </button>
          <button type="button" className="btn btn-quiet" onClick={() => go('board')}>
            Leaderboard
          </button>
        </nav>

        <label className="check">
          <input type="checkbox" checked={flair} onChange={(e) => void onFlair(e.target.checked)} />
          <span>Show my streak as user flair</span>
        </label>
      </div>
    </div>
  );
}
