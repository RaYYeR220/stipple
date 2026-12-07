import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { Pt } from '../../shared/field';
import { nameColour } from '../../shared/namer';
import type { CrowdSnapshot, CuePublic, GuessResponse, SlotResult } from '../../shared/types';
import { api, errorText } from '../api';
import { sound } from '../audio';
import type { CrowdLayer } from '../field/Crowd';
import { Field } from '../field/Field';
import { newPoints } from '../field/geometry';
import { throttle } from '../lib/throttle';
import { promptLogin, reducedMotion } from '../platform';
import { onDayPing } from '../realtime';
import { useAfter, useCountUp } from './hooks';
import { FIRST_DOTS, splitCaption, standing } from './text';
import { Credit, Swatch } from './ui';

export type RoundProps = {
  cue: CuePublic;
  /** Beside the credit, e.g. "3 more". */
  meta?: ReactNode;
  /** First-time hint while nothing is placed yet. */
  hint?: boolean;
  /** Extra controls under the cue (Flag). */
  tools?: ReactNode;
  /** Whose dots the percentile is against: "today's players". */
  scope: string;
  /** The crowd is final (an earlier day): the ranking never says "so far". */
  closed?: boolean;
  canPlay: boolean;
  /** Stores the dot; the server answers with the target and the crowd. */
  lock: (p: Pt) => Promise<GuessResponse>;
  /** Already resolved without a dot placed now: reveal at once (Fresh cues, or the player's own cue). */
  prefilled?: SlotResult | null;
  nextLabel: ReactNode;
  onNext: () => void;
  /** Day whose realtime pings bring new dots into an open reveal. */
  liveDay?: number;
};

type Phase = 'place' | 'locking' | 'reveal';

const FINE = typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches;
/** Reveal timeline (ms after Lock): the target draws in, then the crowd rains, then the score. */
const TARGET_AT = 380;
const RAIN_AT = 640;
const SCORE_AT = 1100;
/** More than this many unseen dots in one refetch (a resampled big crowd) re-lands the crowd instead. */
const MAX_LIVE_BATCH = 60;

/**
 * One cue, start to end: place a dot on the full field (loupe, Lock), then the reveal: the field
 * fades to the ground, the target draws in and the crowd rains in as windows onto the field, then
 * the score, the caption and live arrivals.
 */
export function Round(props: RoundProps) {
  const { cue, prefilled, lock, canPlay, liveDay } = props;
  const [phase, setPhase] = useState<Phase>(prefilled ? 'reveal' : 'place');
  const [dot, setDot] = useState<Pt | null>(null);
  const [preview, setPreview] = useState<Pt | null>(null);
  const [announce, setAnnounce] = useState('');
  const [result, setResult] = useState<SlotResult | null>(prefilled ?? null);
  const [crowd, setCrowd] = useState<CrowdSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const layer = useRef<CrowdLayer | null>(null);
  const shown = useRef<Pt[]>([]);
  const revealing = phase === 'reveal';
  const scoreIn = useAfter(revealing, prefilled ? SCORE_AT - RAIN_AT : SCORE_AT);
  const hintIn = useAfter(revealing, 2600);

  const onLayer = useCallback((l: CrowdLayer | null) => {
    layer.current = l;
  }, []);

  /** Target then crowd; `lead` is how much of the timeline has already passed. */
  const land = useCallback((target: Pt, c: CrowdSnapshot, lead: number) => {
    const l = layer.current;
    if (!l) return;
    const still = reducedMotion();
    l.setTarget(target, true, still ? 0 : Math.max(0, TARGET_AT - lead));
    l.rain(c.points, { delay: still ? 0 : Math.max(0, RAIN_AT - lead) });
    shown.current = c.points;
  }, []);

  // A pre-filled slot: fetch its crowd and reveal straight away.
  useEffect(() => {
    if (!prefilled) return;
    let live = true;
    api
      .crowd(prefilled.cueId)
      .then((c) => {
        if (!live) return;
        setCrowd(c);
        land(prefilled.target, c, RAIN_AT);
      })
      .catch((e: unknown) => {
        if (!live) return;
        layer.current?.setTarget(prefilled.target, true);
        setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [prefilled, land]);

  // Live dots: a ping on this cue refetches its crowd (at most every 2 s) and lands what is new.
  const revealId = revealing ? result?.cueId : undefined;
  useEffect(() => {
    if (revealId === undefined || liveDay === undefined) return;
    let live = true;
    const refetch = throttle(() => {
      api
        .crowd(revealId)
        .then((c) => {
          if (!live) return;
          const fresh = newPoints(shown.current, c.points);
          if (fresh.length > MAX_LIVE_BATCH) layer.current?.rain(c.points, { instant: true });
          else if (fresh.length) layer.current?.add(fresh);
          shown.current = c.points;
          setCrowd(c);
        })
        .catch(() => {
          // a missed refresh only delays the next one
        });
    }, 2000);
    const off = onDayPing(liveDay, (p) => {
      if (p.cueId === revealId) refetch();
    });
    return () => {
      live = false;
      off();
      refetch.cancel();
    };
  }, [revealId, liveDay]);

  const lockIn = async () => {
    if (!dot || phase !== 'place') return;
    if (!canPlay) {
      promptLogin();
      return;
    }
    setPhase('locking');
    setError(null);
    sound.tick('lock');
    try {
      const res = await lock(dot);
      setResult(res.result);
      setCrowd(res.crowd);
      setPhase('reveal');
      land(res.result.target, res.crowd, 0);
      sound.rain(res.crowd.points.length, reducedMotion() ? 0 : RAIN_AT);
      // Keyboard flow: Enter again goes on to the next cue.
      requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.round .next')?.focus({ preventScroll: true }));
    } catch (e) {
      setPhase('place');
      setError(errorText(e));
    }
  };

  const onChange = (p: Pt) => {
    sound.tick('drop');
    setDot(p);
    setPreview(null);
    setAnnounce(`Your dot: ${nameColour(p)}`);
  };
  const onPreview = (p: Pt | null) => {
    setPreview((old) => (old && p && old.x === p.x && old.y === p.y ? old : p));
  };

  const placing = !revealing;
  const yourDot = placing ? dot : (result?.guess ?? null);
  // The cue word fits its line: shorter words set larger, up to the display size.
  const wordStyle = { '--len': Math.max(4, cue.text.length) } as CSSProperties;

  return (
    <div className="round" data-phase={phase}>
      {/* The one live region of a round: the dot while placing, then the score once it shows. */}
      <p className="sr-only" aria-live="polite">
        {revealing ? (scoreIn && result ? revealSpeech(result, crowd, props.scope, props.closed === true) : '') : announce}
      </p>
      <section className="cue" aria-label="Cue">
        <h2 className="cue-word display" style={wordStyle}>
          {cue.text}
        </h2>
        <div className="cue-meta">
          <Credit cue={cue} />
          {props.meta ? <span className="cue-step">{props.meta}</span> : null}
          {props.tools ? <span className="cue-tools">{props.tools}</span> : null}
        </div>
      </section>

      <div className="plate">
        <Field
          interactive={phase === 'place'}
          faded={revealing}
          peek={revealing}
          value={yourDot}
          onChange={onChange}
          onPreview={onPreview}
          onCommit={() => void lockIn()}
          onLayer={onLayer}
          label={`Colour field for “${cue.text}”. Hue runs left to right, light to dark top to bottom. Arrow keys move your dot, Shift moves faster, Enter locks it in.`}
        />
        <span className={`peek-hint${hintIn ? ' on' : ''}`} aria-hidden="true">
          Hold to see the field
        </span>
      </div>

      <section className="bot" aria-label={placing ? 'Your dot' : 'Reveal'}>
        <div className="read">
          <div className={`read-place${placing || (!scoreIn && !prefilled) ? '' : ' hide'}`} aria-hidden={!placing}>
            <PlaceReadout cue={cue} hint={props.hint === true} dot={yourDot} preview={placing ? preview : null} locked={!placing} />
            {error && placing ? (
              <p className="error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
          {result && scoreIn ? (
            <div className="read-reveal">
              <Reveal result={result} crowd={crowd} scope={props.scope} closed={props.closed === true} prefilled={!!prefilled} error={error} />
            </div>
          ) : null}
        </div>
        {placing ? (
          <button
            type="button"
            className={`btn ${dot ? 'btn-primary' : 'btn-secondary'} act lock`}
            disabled={!dot || phase === 'locking'}
            onClick={() => void lockIn()}
          >
            {phase === 'locking' ? 'Locking in…' : !dot ? 'Drop a dot first' : canPlay ? 'Lock in' : 'Log in to lock in'}
          </button>
        ) : (
          <button type="button" className="btn btn-primary act next" onClick={props.onNext}>
            {props.nextLabel}
          </button>
        )}
      </section>
    </div>
  );
}

/** Under the field while placing: the colour's name, or how to start. */
function PlaceReadout(props: { cue: CuePublic; hint: boolean; dot: Pt | null; preview: Pt | null; locked: boolean }) {
  const { cue, hint, dot, preview } = props;
  const p = preview ?? dot;
  if (!p) {
    return (
      <>
        <p className="nm is-empty">
          {hint ? (
            <>
              Drop a dot where <i>{cue.text}</i> lives
            </>
          ) : FINE ? (
            'Click the field to drop your dot'
          ) : (
            'Press and drag on the field'
          )}
        </p>
        <p className="hl">{FINE ? 'Hover to read a colour · arrows nudge · Enter locks' : 'The loupe shows the colour under your finger'}</p>
      </>
    );
  }
  return (
    <>
      <p className="nm">{nameColour(p)}</p>
      <p className="hl">
        {props.locked
          ? 'Your dot, locked in'
          : preview
            ? FINE
              ? 'Click to drop your dot here'
              : 'Let go to drop your dot'
            : FINE
              ? 'Lock it in, or click to move it'
              : 'Lock it in, or drag to fine-tune'}
      </p>
    </>
  );
}

function Reveal(p: { result: SlotResult; crowd: CrowdSnapshot | null; scope: string; closed: boolean; prefilled: boolean; error: string | null }) {
  const { result, crowd } = p;
  const author = result.via === 'author';
  const rank = crowd ? standing(result.percentile, crowd.n, p.scope, p.closed) : null;
  const pct = Math.round(useCountUp(result.match, !author));
  return (
    <div>
      {author ? (
        <>
          <p className="pct-alt display">Your cue</p>
          <p className="cap">
            Here’s how the crowd read it. They averaged <em>{result.match}%</em>, and that’s your score for this slot
            {crowd ? ` · ${crowd.n} ${crowd.n === 1 ? 'dot' : 'dots'}` : ''}.
          </p>
        </>
      ) : (
        <>
          <p className="pct">
            <b className="display" aria-hidden="true">
              {pct}%
            </b>
            <span aria-hidden="true">match</span>
            <span className="sr-only">{result.match}% match</span>
          </p>
          <p className="cap">{rank ? <Standing text={curly(rank)} /> : crowd ? curly(FIRST_DOTS) : ' '}</p>
        </>
      )}
      <p className="names">
        <span>
          <Swatch pt={result.target} target />
          target <em>{nameColour(result.target)}</em>
        </span>
        {result.guess ? (
          <span>
            <Swatch pt={result.guess} />
            yours <em>{nameColour(result.guess)}</em>
          </span>
        ) : null}
      </p>
      {crowd?.split ? <p className="split">{splitCaption(crowd.split)}.</p> : null}
      {p.prefilled && result.via === 'fresh' ? <p className="note">You read this one in Fresh cues</p> : null}
      {p.error ? <p className="error">{p.error}</p> : null}
    </div>
  );
}

/** What the live region says when a reveal's score shows. */
function revealSpeech(result: SlotResult, crowd: CrowdSnapshot | null, scope: string, closed: boolean): string {
  const names = `Target ${nameColour(result.target)}${result.guess ? `, yours ${nameColour(result.guess)}` : ''}.`;
  const split = crowd?.split ? ` ${splitCaption(crowd.split)}.` : '';
  if (result.via === 'author') return `Your cue. The crowd averaged ${result.match}%, and that is your score for this slot. ${names}${split}`;
  const rank = crowd ? standing(result.percentile, crowd.n, scope, closed) : null;
  return `${result.match}% match. ${rank ? `${curly(rank)}.` : crowd ? `${curly(FIRST_DOTS)}.` : ''} ${names}${split}`;
}

/** Straight apostrophes from shared copy, set as typographic ones. */
const curly = (s: string) => s.replace(/'/g, '’');

/** "closer than 81% of today's players", with the figure in ink. */
function Standing({ text }: { text: string }) {
  const m = /^(.*?)(\d+%|all)(.*)$/.exec(text);
  if (!m) return <>{text}</>;
  return (
    <>
      {m[1]}
      <em>{m[2]}</em>
      {m[3]}
    </>
  );
}
