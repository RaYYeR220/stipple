import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { fieldHex } from '../../../shared/field';
import { nameColour } from '../../../shared/namer';
import type { AtlasEntry, CrowdSnapshot } from '../../../shared/types';
import { api, errorText } from '../../api';
import type { CrowdLayer } from '../../field/Crowd';
import { Field } from '../../field/Field';
import { Painting } from '../../painting/Painting';
import { reducedMotion } from '../../platform';
import { layoutLabels } from '../atlasLayout';
import { fmt, plural, splitCaption } from '../text';
import { Notice, Swatch } from '../ui';

/** Label size grows with the number of dots on the cue. */
const labelSize = (plays: number) => 12 + Math.min(7, Math.log2(1 + plays));

/**
 * The Atlas: every cue from a past day, placed where the crowd put it, over the community painting
 * (so each word sits on its own crowd's cloud). Tap a word for its crowd.
 */
export function Atlas() {
  const [entries, setEntries] = useState<AtlasEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<AtlasEntry | null>(null);
  const [crowd, setCrowd] = useState<CrowdSnapshot | null>(null);
  const [crowdError, setCrowdError] = useState<string | null>(null);
  const layer = useRef<CrowdLayer | null>(null);
  const paintRef = useRef<HTMLDivElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const onLayer = useCallback((l: CrowdLayer | null) => {
    layer.current = l;
  }, []);

  useEffect(() => {
    api
      .atlas()
      .then(setEntries)
      .catch((e: unknown) => setError(errorText(e)));
  }, []);

  // The painting under the words: every revealed dot, so each word sits on its own cloud.
  useEffect(() => {
    const host = paintRef.current;
    if (!host) return;
    let painting: Painting | null = null;
    let live = true;
    api
      .painting()
      .then((p) => {
        if (!live || p.points.length === 0) return;
        // Exact field mapping (the words and the selected crowd sit on it), drawn with a 4 px overhang so
        // dots at the plate's edges stay whole.
        painting = new Painting(host, { reduced: reducedMotion, arrivals: false, fit: false, bleed: 4 });
        painting.setPoints(p.points);
      })
      .catch(() => {
        // the words stand on their own without it
      });
    return () => {
      live = false;
      painting?.destroy();
    };
  }, []);

  // Labels: pins exactly at the crowd's spot, names placed around them without overlaps.
  useLayoutEffect(() => {
    const host = labelsRef.current;
    if (!host || !entries?.length) return;
    const run = () => {
      const W = host.clientWidth;
      const H = host.clientHeight;
      if (!W || !H) return;
      const words = [...host.querySelectorAll<HTMLElement>('.atlas-word')];
      const byId = new Map(entries.map((e) => [e.cueId, e]));
      const items = words.flatMap((el) => {
        const e = byId.get(el.dataset.id ?? '');
        const t = el.querySelector<HTMLElement>('.atlas-text');
        return e && t ? [{ id: e.cueId, ax: e.at.x * W, ay: e.at.y * H, w: t.offsetWidth, h: t.offsetHeight, weight: e.plays }] : [];
      });
      const out = new Map(layoutLabels(items, W, H).map((o) => [o.id, o]));
      for (const el of words) {
        const o = out.get(el.dataset.id ?? '');
        const it = items.find((i) => i.id === el.dataset.id);
        if (!o || !it) continue;
        el.style.transform = `translate(${o.x.toFixed(1)}px, ${o.y.toFixed(1)}px)`;
        el.classList.toggle('is-crowded', !o.shown);
        const pin = el.querySelector<HTMLElement>('.atlas-pin');
        if (pin) pin.style.transform = `translate(${(it.ax - o.x).toFixed(1)}px, ${(it.ay - o.y).toFixed(1)}px) translate(-50%, -50%)`;
      }
    };
    run();
    const ro = new ResizeObserver(run);
    ro.observe(host);
    return () => ro.disconnect();
  }, [entries]);

  const select = async (e: AtlasEntry | null) => {
    setSel(e);
    setCrowd(null);
    setCrowdError(null);
    const l = layer.current;
    l?.clear();
    if (!e) return;
    l?.setTarget(e.target, true);
    try {
      const c = await api.crowd(e.cueId);
      setCrowd(c);
      layer.current?.rain(c.points, { delay: 300 });
    } catch (err) {
      setCrowdError(errorText(err));
    }
  };

  if (error) return <Notice>{error}</Notice>;

  return (
    <div className="atlas">
      <div className="atlas-field">
        <Field label="The Atlas: past cues placed where the crowd put them. Press and hold to see the field." onLayer={onLayer} faded peek>
          <div className={`atlas-paint${sel ? ' is-dim' : ''}`} ref={paintRef} aria-hidden="true" />
          <div className={`atlas-labels${sel ? ' has-sel' : ''}`} ref={labelsRef}>
            {(entries ?? []).map((e) => (
              <button
                key={e.cueId}
                type="button"
                data-id={e.cueId}
                className={`atlas-word${sel?.cueId === e.cueId ? ' is-sel' : ''}`}
                style={{ fontSize: `${labelSize(e.plays)}px` }}
                aria-pressed={sel?.cueId === e.cueId}
                aria-label={`${e.text}, day ${e.day}, ${plural(e.plays, 'dot')}, read as ${nameColour(e.at)}`}
                onClick={() => void select(sel?.cueId === e.cueId ? null : e)}
              >
                <span className="atlas-pin" style={{ background: fieldHex(e.at) }} aria-hidden="true" />
                <span className="atlas-text">{e.text}</span>
              </button>
            ))}
          </div>
        </Field>
      </div>

      <section className="atlas-sheet" aria-live="polite">
        {sel ? (
          <>
            <div className="atlas-head">
              <h2 className="atlas-title display">{sel.text}</h2>
              <button type="button" className="btn btn-quiet btn-small" onClick={() => void select(null)}>
                Close
              </button>
            </div>
            <p className="atlas-meta">
              #{sel.day} · {sel.author ? `cue by u/${sel.author}` : 'house cue'} · {plural(crowd?.n ?? sel.plays, 'dot')}
            </p>
            <p className="names">
              <span>
                <Swatch pt={sel.target} target />
                Target: {nameColour(sel.target)}
              </span>
              <span>
                <Swatch pt={sel.at} />
                The crowd: {nameColour(sel.at)}
              </span>
            </p>
            {crowd?.split ? <p className="split">{splitCaption(crowd.split)}</p> : null}
            {crowd && crowd.mean !== null ? <p className="note">The crowd averaged {fmt(crowd.mean)}% on it.</p> : null}
            {crowdError ? <p className="error">{crowdError}</p> : null}
          </>
        ) : entries && entries.length === 0 ? (
          <p className="atlas-intro">
            The Atlas starts tomorrow. Every cue lands here once its day closes, placed where the crowd put it: this community’s own colour
            dictionary.
          </p>
        ) : (
          <p className="atlas-intro">
            This community’s colour dictionary: every past cue, placed where the crowd put it. Tap a word to see its crowd.
          </p>
        )}
      </section>
    </div>
  );
}
