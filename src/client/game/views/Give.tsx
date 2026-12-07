import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { DealResponse } from '../../../shared/types';
import { api, errorText } from '../../api';
import type { View } from '../App';
import { cueDraftProblem, cueReason, plural } from '../text';

/** "Leave a cue": three dealt colours, pick one, name it in one or two everyday words. */
export function Give({ go }: { go: (v: View) => void }) {
  const [deal, setDeal] = useState<DealResponse | null>(null);
  const [pick, setPick] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [dealError, setDealError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [left, setLeft] = useState<number | null>(null);
  const [done, setDone] = useState<{ text: string; hex: string; name: string } | null>(null);
  const started = useRef(false);

  // One deal per visit: dealing spends one of the day's deals.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    api
      .deal()
      .then((d) => {
        setDeal(d);
        setLeft(d.cuesLeft);
      })
      .catch((e: unknown) => setDealError(errorText(e)))
      .finally(() => setBusy(false));
  }, []);

  const redeal = async () => {
    setBusy(true);
    setMsg(null);
    setDealError(null);
    try {
      const d = await api.deal();
      setDeal(d);
      setLeft(d.cuesLeft);
      setPick(null);
      setDone(null);
      setText('');
    } catch (e) {
      setDealError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const option = deal && pick !== null ? deal.options[pick] : undefined;
    if (!option) {
      setMsg('Pick one of the three colours first.');
      return;
    }
    const problem = cueDraftProblem(text);
    if (problem) {
      setMsg(problem);
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const clean = text.trim().replace(/\s+/g, ' ').toLowerCase();
      const r = await api.cue({ token: option.token, text: clean });
      if (r.ok) {
        setDone({ text: clean, hex: option.hex, name: option.name });
        setLeft((n) => (n === null ? n : Math.max(0, n - 1)));
      } else {
        setMsg(cueReason(r.reason));
        if (r.reason === 'limit') setLeft(0);
      }
    } catch (err) {
      setMsg(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="give">
        <div className="give-done" role="status">
          <span className="give-chip" style={{ background: done.hex }} aria-hidden="true" />
          <h2 className="give-title display">“{done.text}” is live</h2>
          <p className="give-sub">
            Your cue for {done.name} is in Fresh cues now. Once enough players have read it, it can be picked for a daily palette, with your name on it.
          </p>
        </div>
        <div className="actions">
          <button type="button" className="btn btn-primary btn-block" onClick={() => go('fresh')}>
            Play fresh cues
          </button>
          {left !== 0 ? (
            <button type="button" className="btn btn-secondary btn-block" disabled={busy} onClick={() => void redeal()}>
              Leave another cue
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <form className="give" onSubmit={(e) => void submit(e)} noValidate>
      <h2 className="give-title display">Pick a colour, then name it</h2>
      <p className="give-sub">One or two everyday words. No colour words: the crowd has to read your mind.</p>

      {dealError ? (
        <p className="error" role="alert">
          {dealError}
        </p>
      ) : null}

      <div className="options" role="radiogroup" aria-label="Dealt colours" aria-busy={busy && !deal}>
        {(deal?.options ?? [null, null, null]).map((o, k) =>
          o ? (
            <button
              key={o.token}
              type="button"
              role="radio"
              aria-checked={pick === k}
              className={`option${pick === k ? ' is-sel' : ''}`}
              onClick={() => {
                setPick(k);
                setMsg(null);
              }}
            >
              <span className="option-sw" style={{ background: o.hex }} aria-hidden="true" />
              <span className="option-name">{o.name}</span>
            </button>
          ) : (
            <span key={k} className="option is-empty" aria-hidden="true">
              <span className="option-sw" />
              <span className="option-name">&nbsp;</span>
            </span>
          ),
        )}
      </div>

      <label className="field-label" htmlFor="cue-text">
        Your cue
      </label>
      <input
        id="cue-text"
        className="text-input cue-input display"
        type="text"
        inputMode="text"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={24}
        placeholder="e.g. old denim"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setMsg(null);
        }}
        aria-describedby="cue-msg"
      />
      <p id="cue-msg" className={msg ? 'error' : 'hint'} aria-live="polite">
        {msg ?? 'One or two words, 24 letters at most.'}
      </p>

      <button type="submit" className="btn btn-primary btn-block" disabled={busy || !deal || left === 0}>
        {busy && deal ? 'Sending…' : 'Leave this cue'}
      </button>
      <p className="give-meta">
        {left !== null ? <span>{left === 0 ? 'No cues left today' : `${plural(left, 'cue')} left today`}</span> : null}
        <button type="button" className="btn btn-quiet btn-small" disabled={busy} onClick={() => void redeal()}>
          Deal new colours
        </button>
      </p>
    </form>
  );
}
