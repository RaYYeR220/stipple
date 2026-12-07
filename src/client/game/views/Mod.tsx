import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { ModCue, ModQueue, Tier } from '../../../shared/types';
import { api, errorText } from '../../api';
import { toast } from '../../platform';
import { plural } from '../text';
import { Notice } from '../ui';

type Action = 'feature' | 'approve' | 'remove' | 'restore';

/** The mod desk: pending and flagged community cues, and custom house cues. Moderators only. */
export function Mod() {
  const [queue, setQueue] = useState<ModQueue | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let live = true;
    api
      .modQueue()
      .then((q) => {
        if (live) setQueue(q);
      })
      .catch((e: unknown) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [tick]);

  const act = async (c: ModCue, action: Action) => {
    setBusy(`${c.id}:${action}`);
    try {
      await api.modAction(c.id, action);
      toast(`${action === 'feature' ? 'Featured' : action === 'approve' ? 'Approved' : action === 'remove' ? 'Removed' : 'Restored'}: “${c.text}”`);
      reload();
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  if (error) return <Notice>{error}</Notice>;

  return (
    <div className="mod">
      <ModList title="Pending" empty="No pending community cues." cues={queue?.pending} busy={busy} actions={['approve', 'feature', 'remove']} onAct={act} />
      <ModList title="Flagged" empty="Nothing flagged." cues={queue?.flagged} busy={busy} actions={['restore', 'remove']} onAct={act} />
      <HouseForm />
    </div>
  );
}

function ModList(p: { title: string; empty: string; cues: ModCue[] | undefined; busy: string | null; actions: Action[]; onAct: (c: ModCue, a: Action) => Promise<void> }) {
  return (
    <section className="mod-section">
      <h2 className="section-title display">
        {p.title}
        {p.cues ? <span className="count"> {p.cues.length}</span> : null}
      </h2>
      {!p.cues ? (
        <div className="loading" aria-busy="true" />
      ) : p.cues.length === 0 ? (
        <p className="empty">{p.empty}</p>
      ) : (
        <ul className="mod-list">
          {p.cues.map((c) => (
            <li key={c.id} className="mod-item">
              <span className="mod-sw" style={{ background: c.hex }} aria-hidden="true" />
              <span className="mod-text">
                <b>{c.text}</b>
                <span className="mod-meta">
                  u/{c.author} · {plural(c.plays, 'dot')}
                  {c.mean !== null ? ` · mean ${c.mean}%` : ''}
                  {c.flags ? ` · ${plural(c.flags, 'flag')}` : ''}
                </span>
              </span>
              <span className="mod-actions">
                {p.actions.map((a) => (
                  <button key={a} type="button" className="btn btn-secondary btn-small" disabled={p.busy !== null} onClick={() => void p.onAct(c, a)}>
                    {p.busy === `${c.id}:${a}` ? '…' : a[0]!.toUpperCase() + a.slice(1)}
                  </button>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function HouseForm() {
  const [hex, setHex] = useState('#6a8caf');
  const [text, setText] = useState('');
  const [tier, setTier] = useState<Tier>(2);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^#[0-9a-f]{6}$/i.test(hex)) {
      setMsg('Colour must be #rrggbb.');
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.modHouse({ hex, text: text.trim(), tier });
      setMsg(`Added “${text.trim()}” at ${r.hex} (nearest colour on the field).`);
      setText('');
    } catch (err) {
      setMsg(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mod-section">
      <h2 className="section-title display">Add a house cue</h2>
      <form className="house" onSubmit={(e) => void submit(e)}>
        <label className="field-label" htmlFor="house-hex">
          Colour
        </label>
        <div className="house-colour">
          <input id="house-hex-picker" type="color" value={hex} onChange={(e) => setHex(e.target.value)} aria-label="Pick a colour" />
          <input id="house-hex" className="text-input" type="text" value={hex} maxLength={7} onChange={(e) => setHex(e.target.value.trim())} />
        </div>
        <label className="field-label" htmlFor="house-text">
          Cue
        </label>
        <input id="house-text" className="text-input" type="text" maxLength={24} value={text} onChange={(e) => setText(e.target.value)} placeholder="one or two words" />
        <label className="field-label" htmlFor="house-tier">
          Difficulty
        </label>
        <select id="house-tier" className="text-input" value={tier} onChange={(e) => setTier(Number(e.target.value) as Tier)}>
          <option value={1}>1 · easy</option>
          <option value={2}>2 · medium</option>
          <option value={3}>3 · hard</option>
        </select>
        <p className={msg ? 'note' : 'hint'} aria-live="polite">
          {msg ?? 'Daily palettes prefer custom house cues for their tier.'}
        </p>
        <button type="submit" className="btn btn-primary btn-block" disabled={busy || text.trim() === ''}>
          Add house cue
        </button>
      </form>
    </section>
  );
}
