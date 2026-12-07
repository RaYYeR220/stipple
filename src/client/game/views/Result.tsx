import { useEffect, useMemo, useRef, useState } from 'react';
import { fieldHex } from '../../../shared/field';
import type { Pt } from '../../../shared/field';
import { nameColour } from '../../../shared/namer';
import { shareText } from '../../../shared/share';
import type { CrowdSnapshot, PaintingResponse, SlotResult, TodayResponse } from '../../../shared/types';
import { ApiError, api, errorText } from '../../api';
import { sound } from '../../audio';
import { Painting } from '../../painting/Painting';
import { coverageGain, pctFine } from '../../painting/coverage';
import { flyIn } from '../../painting/flyIn';
import { reducedMotion, store, subredditName, toast } from '../../platform';
import type { View } from '../App';
import { useAfter, useCountUp } from '../hooks';
import { fmt, isEarlier, plural, resultLine, streakText } from '../text';
import { Cloud } from './Cloud';

const COUNT_WORDS = ['no', 'one', 'two', 'three', 'four', 'five'];
/** After the painting has filled in, a beat before the player's dots fly to it. */
const FLY_AFTER_MS = 250;

/**
 * The day's end: the total, five small clouds (each cue's crowd around its target, your dot
 * ringed), and the community painting, into which your dots fly: you leave your mark. Then what
 * to do next.
 */
export function Result({ today, go }: { today: TodayResponse; go: (v: View) => void }) {
  const earlier = isEarlier(today);
  const results = useMemo(() => today.results.filter((r): r is SlotResult => r !== null), [today]);
  const total = today.total ?? results.reduce((s, r) => s + r.match, 0);
  const shownTotal = Math.round(useCountUp(total, true, 700));
  // Written into the live region just after mount, so it is announced (a region born full is not).
  const announce = useAfter(true, 400);
  const [sel, setSel] = useState(0);
  const [crowds, setCrowds] = useState<(CrowdSnapshot | null)[]>(() => results.map(() => null));
  const [share, setShare] = useState<'idle' | 'busy' | 'done' | 'closed'>(() => (store.get(`shared:${today.day}`) ? 'done' : 'idle'));
  const [joined, setJoined] = useState(() => store.get('joined') === '1');
  const [joining, setJoining] = useState(false);
  const [flair, setFlair] = useState(() => store.get('flair') === '1');

  // The last target sets the accent (the streak mark).
  const last = results.at(-1)?.target;
  useEffect(() => {
    if (last) document.documentElement.style.setProperty('--accent', fieldHex(last));
  }, [last]);

  // Each cue's crowd, for its cloud. The day is done, so every crowd is open.
  const ids = results.map((r) => r.cueId).join(',');
  useEffect(() => {
    let live = true;
    ids.split(',').forEach((id, k) => {
      if (!id) return;
      api
        .crowd(id)
        .then((c) => {
          if (live) setCrowds((cs) => cs.map((x, j) => (j === k ? c : x)));
        })
        .catch(() => {
          // a cloud without its crowd still shows the target and your dot
        });
    });
    return () => {
      live = false;
    };
  }, [ids]);

  const onShare = async () => {
    setShare('busy');
    try {
      await api.share(today.day);
      store.set(`shared:${today.day}`, '1');
      setShare('done');
      toast('Your score is in the comments.');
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
  const posted = shareText(today.day, total, results.map((r) => r.match));
  const as = today.username ? ` as u/${today.username}` : '';

  return (
    <div className="result">
      <section className="r-score">
        <p className="r-num display" aria-hidden="true">
          {shownTotal}
        </p>
        <p className="sr-only" aria-live="polite">
          {announce ? `${total} out of 500${earlier ? '' : ' today'}, ${resultLine(today.percentile, total, earlier)}.` : ''}
        </p>
        <p className="r-of">
          of 500 · <ResultLine percentile={today.percentile} total={total} earlier={earlier} />
        </p>
        <p className="streak">
          <i aria-hidden="true" />
          {streakText(today.streak, earlier)}
        </p>
      </section>

      <div className="clouds" role="group" aria-label="Your five cues: the crowd around each target, your dot ringed">
        {results.map((r, k) => {
          const cue = today.cues[k];
          const mine = r.guess ? nameColour(r.guess) : 'your own cue';
          return (
            <button
              key={r.cueId}
              type="button"
              className={`cl${sel === k ? ' is-sel' : ''}`}
              aria-pressed={sel === k}
              aria-label={`${cue?.text ?? ''}: target ${nameColour(r.target)}, yours ${mine}, ${r.match} points`}
              onClick={() => setSel(k)}
            >
              <Cloud target={r.target} guess={r.guess} crowd={crowds[k]?.points ?? null} />
              <span className="cl-w">{cue?.text}</span>
              <span className="cl-pr">
                <i className="cl-sw" style={{ background: fieldHex(r.target) }} />
                {r.guess ? <i className="cl-sw is-yours" data-slot={k} style={{ background: fieldHex(r.guess) }} /> : <i className="cl-sw is-own" />}
                <span className="cl-m display">{r.match}</span>
              </span>
            </button>
          );
        })}
      </div>
      {cur && curCue ? (
        <p className="pal-names">
          <b>{curCue.text}</b> · target {nameColour(cur.target)} · {cur.guess ? `yours ${nameColour(cur.guess)}` : 'your own cue'}
        </p>
      ) : null}

      <PaintingBand day={today.day} results={results} earlier={earlier} />

      <div className="r-act">
        <div className="give-cta">
          <button type="button" className="btn btn-primary btn-block act" aria-describedby="give-sub" onClick={() => go('give')}>
            Leave a cue
          </button>
          <p className="act-sub" id="give-sub">
            The crowd’s best-read cues make tomorrow’s palette.
          </p>
        </div>
        {/* Sharing posts a comment as the player: the button says so, and the exact text shows first. */}
        <div className="share">
          <p className="share-prev">
            <span className="share-cap">Posts this reply to the pinned comment</span>
            <span className="share-text">{posted}</span>
          </p>
          <button type="button" className="btn btn-secondary btn-block" disabled={share !== 'idle'} onClick={() => void onShare()}>
            {share === 'done' ? `Posted${as}` : share === 'busy' ? 'Posting…' : `Post my score${as}`}
          </button>
        </div>
      </div>

      <div className="r-more">
        <nav className="links" aria-label="More">
          <button type="button" className="link" onClick={() => go('fresh')}>
            <span>Fresh cues</span>
          </button>
          <button type="button" className="link" onClick={() => go('atlas')}>
            <span>Atlas</span>
          </button>
          <button type="button" className="link" onClick={() => go('board')}>
            <span>Leaderboard</span>
          </button>
          {!joined && sub ? (
            <button type="button" className="link join" disabled={joining} onClick={() => void onJoin()}>
              <span>Join r/{sub}</span>
            </button>
          ) : null}
        </nav>
        <label className="check">
          <input type="checkbox" checked={flair} onChange={(e) => void onFlair(e.target.checked)} />
          <span>Show my streak as user flair</span>
        </label>
      </div>
    </div>
  );
}

function ResultLine({ percentile, total, earlier }: { percentile: number | null; total: number; earlier: boolean }) {
  const text = resultLine(percentile, total, earlier);
  const m = /^(closer than )(\d+%)(.*)$/.exec(text);
  return m ? (
    <>
      {m[1]}
      <em>{m[2]}</em>
      {m[3]}
    </>
  ) : (
    <>{text}</>
  );
}

/**
 * The community painting with the player's dots flying into it: every dot from past days (never
 * today's crowd), then the player's own dots of this day, which join it for real at 00:00 UTC.
 * On an earlier day the painting is shown as it is: dots placed after a day never join it.
 */
function PaintingBand({ day, results, earlier }: { day: number; results: SlotResult[]; earlier: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const [paint, setPaint] = useState<PaintingResponse | null | 'error'>(null);
  const [landed, setLanded] = useState(false);
  const guesses = useMemo(
    () => (earlier ? [] : results.flatMap((r, k) => (r.guess ? [{ slot: k, p: r.guess }] : []))),
    [results, earlier],
  );

  useEffect(() => {
    let live = true;
    api
      .painting(day)
      .then((p) => {
        if (live) setPaint(p);
      })
      .catch(() => {
        if (live) setPaint('error');
      });
    return () => {
      live = false;
    };
  }, [day]);

  // The player's dots, as the server has them (`mine`), else as this page does. None on an earlier day.
  const mine: Pt[] = useMemo(() => {
    if (earlier) return [];
    if (paint && paint !== 'error' && paint.mine && paint.mine.length === guesses.length) return paint.mine;
    return guesses.map((g) => g.p);
  }, [paint, guesses, earlier]);

  useEffect(() => {
    const el = host.current;
    if (!el || !paint || paint === 'error') return;
    let cancelFly = () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    let started = false;
    const painting = new Painting(el, {
      reduced: reducedMotion,
      arrivals: false,
      onProgress: (k) => {
        if (k < 1 || started || earlier) return;
        started = true;
        timer = setTimeout(
          () => {
            const flights = guesses.flatMap((g, j) => {
              const from = document.querySelector(`.cl-sw.is-yours[data-slot="${g.slot}"]`);
              const to = mine[j];
              return from && to ? [{ from, to }] : [];
            });
            cancelFly = flyIn(flights, painting, { reduced: reducedMotion(), onLand: () => sound.tick('land'), onDone: () => setLanded(true) });
          },
          reducedMotion() ? 0 : FLY_AFTER_MS,
        );
      },
    });
    painting.setPoints(paint.points, mine);
    return () => {
      clearTimeout(timer);
      cancelFly();
      painting.destroy();
    };
  }, [paint, guesses, mine, earlier]);

  const gain = paint && paint !== 'error' ? coverageGain(paint.points, paint.dots, mine) : null;
  const before = paint && paint !== 'error' ? paint.coverage : 0;
  const after = useCountUp(gain ? gain.after : before, landed && gain !== null, 700, before);

  if (paint === 'error') return null;
  const n = COUNT_WORDS[mine.length] ?? fmt(mine.length);
  const empty = paint !== null && paint.days === 0;
  let left: string;
  if (!paint) left = 'The painting';
  else if (earlier) left = empty ? 'The painting fills in as each day ends' : `The painting · ${plural(paint.dots, 'dot')} over ${plural(paint.days, 'day')}`;
  else if (empty) left = landed ? `Your ${n} dots start it at 00:00 UTC` : 'The painting starts with today’s dots';
  else left = landed ? `The painting · with your ${n} dots` : `The painting · ${plural(paint.dots, 'dot')} over ${plural(paint.days, 'day')}`;
  const right = !paint || empty ? '' : landed && gain ? `${pctFine(after)} with yours` : `${pctFine(before)} painted`;

  return (
    <section className="r-paint" aria-label="The community painting">
      <p className="r-paint-lbl">
        <span>{left}</span>
        <em>{right}</em>
      </p>
      <div className={`band${empty ? ' is-empty' : ''}`} ref={host} role="img" aria-label={left} />
    </section>
  );
}
