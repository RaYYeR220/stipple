import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Pt } from '../../shared/field';
import { nameColour } from '../../shared/namer';
import type { CrowdSnapshot, CuePublic, GuessResponse, SlotResult } from '../../shared/types';
import { api, errorText } from '../api';
import type { CrowdLayer } from '../field/Crowd';
import { Field } from '../field/Field';
import { newPoints } from '../field/geometry';
import { throttle } from '../lib/throttle';
import { promptLogin, reducedMotion } from '../platform';
import { onDayPing } from '../realtime';
import { FIRST_DOTS, splitCaption, standing } from './text';
import { Credit, Swatch } from './ui';

export type RoundProps = {
  cue: CuePublic;
  /** Left of the credit line, e.g. "1 / 5". */
  meta?: ReactNode;
  /** One-time hint under the cue text (placement only). */
  hint?: ReactNode;
  /** Extra controls on the cue card (Flag). */
  tools?: ReactNode;
  /** Whose dots the percentile is against: "today's players". */
  scope: string;
  canPlay: boolean;
  /** Stores the dot; the server answers with the target and the crowd. */
  lock: (p: Pt) => Promise<GuessResponse>;
  /** Already resolved without a dot placed now: reveal at once (Fresh cues, or the player's own cue). */
  prefilled?: SlotResult | null;
  nextLabel: string;
  onNext: () => void;
  /** Day whose realtime pings bring new dots into an open reveal. */
  liveDay?: number;
};

type Phase = 'place' | 'locking' | 'reveal';

const EMPTY = typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches ? 'Point at the field' : 'Touch the field';
/** Before the crowd lands, the target ring draws in. */
const RING_LEAD_MS = 450;
/** More than this many unseen dots in one refetch (a resampled big crowd) re-lands the crowd instead. */
const MAX_LIVE_BATCH = 60;

/**
 * One cue, start to end: place a dot (loupe, Lock), then the reveal (target ring, the crowd
 * stippling in, the caption, live arrivals).
 */
export function Round(props: RoundProps) {
  const { cue, prefilled, lock, canPlay, liveDay } = props;
  const [phase, setPhase] = useState<Phase>(prefilled ? 'reveal' : 'place');
  const [dot, setDot] = useState<Pt | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');
  const [result, setResult] = useState<SlotResult | null>(prefilled ?? null);
  const [crowd, setCrowd] = useState<CrowdSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const layer = useRef<CrowdLayer | null>(null);
  const shown = useRef<Pt[]>([]);

  const onLayer = useCallback((l: CrowdLayer | null) => {
    layer.current = l;
  }, []);

  const land = useCallback((target: Pt, c: CrowdSnapshot, animate: boolean) => {
    const l = layer.current;
    if (!l) return;
    l.setTarget(target, animate);
    l.rain(c.points, { delay: animate && !reducedMotion() ? RING_LEAD_MS : 0 });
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
        land(prefilled.target, c, true);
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
  const revealId = phase === 'reveal' ? result?.cueId : undefined;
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
    try {
      const res = await lock(dot);
      setResult(res.result);
      setCrowd(res.crowd);
      setPhase('reveal');
      land(res.result.target, res.crowd, true);
      // Keyboard flow: Enter again goes on to the next cue.
      requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.round .next')?.focus({ preventScroll: true }));
    } catch (e) {
      setPhase('place');
      setError(errorText(e));
    }
  };

  const onChange = (p: Pt) => {
    setDot(p);
    setPreview(null);
    setAnnounce(`Your dot: ${nameColour(p)}`);
  };
  const onPreview = (p: Pt | null) => {
    const n = p ? nameColour(p) : null;
    setPreview((old) => (old === n ? old : n));
  };

  const placing = phase !== 'reveal';
  const yourDot = placing ? dot : (result?.guess ?? null);

  return (
    <div className="round" data-phase={phase}>
      <section className="cue" aria-label="Cue">
        <div className="cue-meta">
          {props.meta ? <span className="cue-step">{props.meta}</span> : null}
          <Credit cue={cue} />
          {props.tools ? <span className="cue-tools">{props.tools}</span> : null}
        </div>
        <h2 className="cue-text">{cue.text}</h2>
        <p className="cue-hint">{placing && props.hint ? props.hint : ' '}</p>
      </section>

      <div className="stage">
        <Field
          interactive={phase === 'place'}
          value={yourDot}
          onChange={onChange}
          onPreview={onPreview}
          onCommit={() => void lockIn()}
          onLayer={onLayer}
          label={`Colour field for “${cue.text}”. Hue runs left to right, light to dark top to bottom. Arrow keys move your dot, Shift moves faster, Enter locks it in.`}
        />
      </div>

      <section className="dock" aria-label={placing ? 'Your dot' : 'Reveal'}>
        {placing ? (
          <>
            <div className="readout">
              <span className="readout-label">{preview ? 'colour' : dot ? 'your dot' : ' '}</span>
              <span className={`readout-value${!preview && !dot ? ' is-empty' : ''}`}>{preview ?? (dot ? nameColour(dot) : EMPTY)}</span>
            </div>
            <span className="sr-only" aria-live="polite">
              {announce}
            </span>
            {error ? (
              <p className="error" role="alert">
                {error}
              </p>
            ) : null}
            <button
              type="button"
              className="btn btn-primary btn-block lock"
              disabled={!dot || phase === 'locking'}
              onClick={() => void lockIn()}
            >
              {phase === 'locking' ? 'Locking in…' : canPlay ? 'Lock in' : 'Log in to lock in'}
            </button>
          </>
        ) : result ? (
          <Reveal
            result={result}
            crowd={crowd}
            scope={props.scope}
            prefilled={!!prefilled}
            error={error}
            nextLabel={props.nextLabel}
            onNext={props.onNext}
          />
        ) : null}
      </section>
    </div>
  );
}

function Reveal(p: {
  result: SlotResult;
  crowd: CrowdSnapshot | null;
  scope: string;
  /** The slot came already resolved: say how. */
  prefilled: boolean;
  error: string | null;
  nextLabel: string;
  onNext: () => void;
}) {
  const { result, crowd } = p;
  const author = result.via === 'author';
  const rank = crowd ? standing(result.percentile, crowd.n, p.scope) : null;
  return (
    <>
      <div className="reveal" aria-live="polite">
        {author ? (
          <p className="caption">
            <b>Your cue</b> — here’s how the crowd read it
          </p>
        ) : (
          <p className="caption">
            <b>{result.match}% match</b>
            {rank ? <> · {rank}</> : null}
          </p>
        )}
        <p className="names">
          {result.guess ? (
            <span>
              <Swatch pt={result.guess} />
              Yours: {nameColour(result.guess)}
            </span>
          ) : null}
          <span>
            <Swatch pt={result.target} target />
            Target: {nameColour(result.target)}
          </span>
        </p>
        {crowd && !rank && !author ? <p className="note">{FIRST_DOTS}</p> : null}
        {crowd?.split ? <p className="split">{splitCaption(crowd.split)}</p> : null}
        {p.prefilled && result.via === 'fresh' ? <p className="note">You read this one in Fresh cues</p> : null}
        {author ? (
          <p className="note">
            The crowd averaged {result.match}% on it. That’s your score for this slot{crowd ? ` · ${crowd.n} dots` : ''}.
          </p>
        ) : null}
        {p.error ? <p className="error">{p.error}</p> : null}
      </div>
      <button type="button" className="btn btn-primary btn-block next" onClick={p.onNext}>
        {p.nextLabel}
      </button>
    </>
  );
}
