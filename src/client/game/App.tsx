import { useCallback, useEffect, useState } from 'react';
import type { TodayResponse } from '../../shared/types';
import { ApiError, api, errorText } from '../api';
import { loggedIn, postDay, promptLogin } from '../platform';
import { Atlas } from './views/Atlas';
import { Board } from './views/Board';
import { Daily } from './views/Daily';
import { Fresh } from './views/Fresh';
import { Give } from './views/Give';
import { Mod } from './views/Mod';
import { Result } from './views/Result';
import { EARLIER_RESULT_NOTE, isEarlier } from './text';
import { Bar, EarlierDay, Notice, SoundToggle } from './ui';

export type Screen = 'play' | 'result' | 'give' | 'fresh' | 'atlas' | 'board' | 'mod';
/** A screen, or `home`: the day's palette, or its result once it is done. */
export type View = Screen | 'home';

const SCREENS: readonly Screen[] = ['play', 'result', 'give', 'fresh', 'atlas', 'board', 'mod'];
const TITLES: Record<Screen, string> = {
  play: 'Stipple',
  result: 'Stipple',
  give: 'Leave a cue',
  fresh: 'Fresh cues',
  atlas: 'Atlas',
  board: 'Leaderboard',
  mod: 'Mod desk',
};
/** Screens that only make sense for a logged-in player. */
const NEEDS_LOGIN: ReadonlySet<Screen> = new Set(['give', 'fresh', 'mod']);

const isDone = (t: TodayResponse) => t.total !== null;
const homeOf = (t: TodayResponse): Screen => (isDone(t) ? 'result' : 'play');

/** A deep link (`#atlas`) opens that screen first; useful for links and local testing. */
function linked(): Screen | null {
  const h = location.hash.replace(/^#/, '');
  return (SCREENS as readonly string[]).includes(h) && h !== 'play' && h !== 'result' ? (h as Screen) : null;
}

export function App() {
  const day = postDay();
  const [today, setToday] = useState<TodayResponse | null>(null);
  const [error, setError] = useState<{ text: string; status: number } | null>(null);
  const [screen, setScreen] = useState<Screen | null>(null);

  useEffect(() => {
    api
      .today(day)
      .then((t) => {
        setToday(t);
        setScreen((s) => s ?? linked() ?? homeOf(t));
      })
      .catch((e: unknown) => setError({ text: errorText(e), status: e instanceof ApiError ? e.status : 0 }));
  }, [day]);

  const show = useCallback((s: Screen) => {
    setScreen(s);
    try {
      history.replaceState(null, '', s === 'play' || s === 'result' ? location.pathname + location.search : `#${s}`);
    } catch {
      // some hosts refuse history changes; the screen still switches
    }
    window.scrollTo(0, 0);
  }, []);

  const go = useCallback(
    (v: View) => {
      if (v !== 'home') {
        show(v);
        return;
      }
      // Home re-reads the day so totals, percentile and streak are current.
      api
        .today(day)
        .then((t) => {
          setToday(t);
          show(homeOf(t));
        })
        .catch((e: unknown) => setError({ text: errorText(e), status: e instanceof ApiError ? e.status : 0 }));
    },
    [day, show],
  );

  if (error) {
    return (
      <div className="app">
        <Bar />
        <main className="view view-scroll">
          <Notice>{error.status === 404 ? 'This palette isn’t up yet. A new one posts every day at 00:00 UTC.' : error.text}</Notice>
        </main>
      </div>
    );
  }

  if (!today || !screen) {
    return (
      <div className="app">
        <Bar />
        <main className="view">
          <div className="loading" aria-busy="true">
            <span className="sr-only">Loading today’s palette</span>
          </div>
        </main>
      </div>
    );
  }

  const home = screen === 'play' || screen === 'result';
  const modLink =
    today.isMod && screen !== 'mod' ? (
      <button type="button" className="btn btn-quiet btn-small bar-mod" onClick={() => show('mod')}>
        Mod desk
      </button>
    ) : null;
  const locked = NEEDS_LOGIN.has(screen) && !today.loggedIn && !loggedIn();

  // The daily round carries its own bar (its pips follow the slot).
  if (screen === 'play') {
    return (
      <div className="app is-play">
        <Daily today={today} onFinished={() => go('home')} barExtra={modLink} />
      </div>
    );
  }

  let body;
  if (locked) {
    body = (
      <Notice
        action={
          <button type="button" className="btn btn-primary" onClick={promptLogin}>
            Log in
          </button>
        }
      >
        Log in to Reddit to {screen === 'give' ? 'leave a cue' : screen === 'fresh' ? 'play fresh cues' : 'use the mod desk'}.
      </Notice>
    );
  } else if (screen === 'result') {
    body = <Result today={today} go={go} />;
  } else if (screen === 'give') {
    body = <Give go={go} />;
  } else if (screen === 'fresh') {
    body = <Fresh go={go} />;
  } else if (screen === 'atlas') {
    body = <Atlas />;
  } else if (screen === 'board') {
    body = <Board day={today.day} earlier={isEarlier(today)} />;
  } else {
    body = today.isMod ? <Mod /> : <Notice>The mod desk is for this subreddit’s moderators.</Notice>;
  }

  return (
    <div className={`app is-${screen}`}>
      <Bar
        title={home ? undefined : TITLES[screen]}
        onBack={home ? undefined : () => go('home')}
        right={
          home ? (
            <>
              {modLink}
              <span className="bar-day">
                #{today.day} · {today.label}
              </span>
              {screen === 'result' ? <SoundToggle /> : null}
            </>
          ) : (
            <>
              {modLink}
              {screen === 'fresh' ? <SoundToggle /> : null}
            </>
          )
        }
      />
      {home && isEarlier(today) ? <EarlierDay note={EARLIER_RESULT_NOTE} url={today.todayPostUrl} /> : null}
      <main className={`view${screen === 'atlas' || screen === 'fresh' ? '' : ' view-scroll'}`}>{body}</main>
    </div>
  );
}
