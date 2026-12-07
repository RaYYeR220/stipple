import { useEffect, useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import type { Pt } from '../../shared/field';
import { reducedMotion } from '../platform';
import { CrowdLayer } from './Crowd';
import { Loupe } from './Loupe';
import { LoupeControl } from './loupeControl';
import { nudge, toClient, toField } from './geometry';
import { GLField } from './renderGL';
import { cpuSize, renderFieldCPU } from './renderCPU';

export type FieldProps = {
  /** Accept presses, drags and arrow keys. */
  interactive?: boolean;
  /** The player's dot (controlled). */
  value?: Pt | null;
  /** The dot was dropped or moved (release, or an arrow key). */
  onChange?: (p: Pt) => void;
  /** The colour under the finger or cursor while pressing or hovering; null when it leaves. */
  onPreview?: (p: Pt | null) => void;
  /** Enter with a dot down. */
  onCommit?: () => void;
  /** The overlay layer for crowds and marks, once mounted (null on unmount). */
  onLayer?: (layer: CrowdLayer | null) => void;
  /** Accessible name of the field. */
  label: string;
  className?: string;
  /** DOM overlays positioned over the field (Atlas labels). */
  children?: ReactNode;
};

const DIRS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** Press radius (px) within which a touch grabs the existing dot instead of jumping to the finger. */
const GRAB_PX = 28;

/**
 * The colour field: WebGL2 (CPU fallback) paint, an overlay canvas for crowds and marks, and the
 * loupe. Nothing else ever sits on the field while a dot is being placed.
 */
export function Field(props: FieldProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const paintRef = useRef<HTMLDivElement>(null);
  const marksRef = useRef<HTMLCanvasElement>(null);
  const loupeRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<CrowdLayer | null>(null);
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });

  // Renderer, overlay, input: set up once per mount; handlers read the latest props.
  useEffect(() => {
    const root = rootRef.current;
    const host = paintRef.current;
    const marks = marksRef.current;
    const loupeEl = loupeRef.current;
    if (!root || !host || !marks || !loupeEl) return;

    let canvas = document.createElement('canvas');
    let gl = GLField.create(canvas);
    if (!gl) canvas = document.createElement('canvas'); // a canvas that tried WebGL can't go 2D
    canvas.className = 'field-paint';
    host.appendChild(canvas);

    const layer = new CrowdLayer(marks, reducedMotion);
    layerRef.current = layer;
    const loupe = new LoupeControl(loupeEl);

    let w = 0;
    let h = 0;
    const paint = () => {
      const cw = root.clientWidth;
      const ch = root.clientHeight;
      if (!cw || !ch) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (gl && !gl.lost) gl.render(Math.round(cw * dpr), Math.round(ch * dpr));
      else if (!gl && (cw !== w || ch !== h)) renderFieldCPU(canvas, ...cpuSize(cw, ch));
      w = cw;
      h = ch;
      layer.resize(cw, ch, dpr);
    };
    const ro = new ResizeObserver(paint);
    ro.observe(root);
    const onLost = (e: Event) => e.preventDefault();
    const onRestored = () => {
      if (gl?.restore()) paint();
    };
    canvas.addEventListener('webglcontextlost', onLost);
    canvas.addEventListener('webglcontextrestored', onRestored);

    latest.current.onLayer?.(layer);
    layer.setYou(latest.current.value ?? null);

    // ---- input
    let pressing = false;
    let pos: Pt | null = null;
    let grab: [number, number] | null = null;
    let keyTimer: ReturnType<typeof setTimeout> | undefined;
    const box = () => root.getBoundingClientRect();
    const showLoupe = (p: Pt, type: string) => {
      const [cx, cy] = toClient(p, box());
      loupe.show(cx, cy, p, type);
    };

    const update = (e: PointerEvent) => {
      const p = toField(e.clientX + (grab?.[0] ?? 0), e.clientY + (grab?.[1] ?? 0), box());
      pos = p;
      layer.setYou(null);
      layer.setReticle(p);
      showLoupe(p, e.pointerType);
      latest.current.onPreview?.(p);
    };
    const down = (e: PointerEvent) => {
      const L = latest.current;
      if (!L.interactive) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      try {
        root.setPointerCapture(e.pointerId);
      } catch {
        // capture is a nicety (drags past the edge); an unknown pointer id must not stop the press
      }
      grab = null;
      if (L.value && e.pointerType !== 'mouse') {
        const [dx, dy] = toClient(L.value, box());
        if (Math.hypot(dx - e.clientX, dy - e.clientY) < GRAB_PX) grab = [dx - e.clientX, dy - e.clientY];
      }
      pressing = true;
      root.classList.add('pressing');
      update(e);
    };
    const move = (e: PointerEvent) => {
      if (!latest.current.interactive) return;
      if (pressing) {
        update(e);
      } else if (e.pointerType === 'mouse') {
        const p = toField(e.clientX, e.clientY, box());
        layer.setReticle(p);
        showLoupe(p, 'mouse');
        latest.current.onPreview?.(p);
      }
    };
    const up = (e: PointerEvent) => {
      if (!pressing) return;
      pressing = false;
      grab = null;
      root.classList.remove('pressing');
      layer.setReticle(null);
      if (e.pointerType !== 'mouse') loupe.hide();
      if (pos) {
        layer.setYou(pos);
        latest.current.onChange?.(pos);
      }
    };
    const leave = (e: PointerEvent) => {
      if (pressing || e.pointerType !== 'mouse') return;
      loupe.hide();
      layer.setReticle(null);
      latest.current.onPreview?.(null);
    };
    const key = (e: KeyboardEvent) => {
      const L = latest.current;
      if (!L.interactive || e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (t?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (e.key === 'Enter') {
        // A focused button handles its own Enter.
        if (t && t !== root && t.closest('button, a')) return;
        if (L.value) {
          e.preventDefault();
          L.onCommit?.();
        }
        return;
      }
      const d = DIRS[e.key];
      if (!d) return;
      e.preventDefault();
      const p = L.value ? nudge(L.value, d[0], d[1], e.shiftKey) : { x: 0.5, y: 0.5 };
      layer.setYou(p);
      showLoupe(p, 'mouse');
      clearTimeout(keyTimer);
      keyTimer = setTimeout(() => loupe.hide(), 900);
      L.onPreview?.(p);
      L.onChange?.(p);
    };

    root.addEventListener('pointerdown', down);
    root.addEventListener('pointermove', move);
    root.addEventListener('pointerup', up);
    root.addEventListener('pointercancel', up);
    root.addEventListener('pointerleave', leave);
    window.addEventListener('keydown', key);

    return () => {
      ro.disconnect();
      clearTimeout(keyTimer);
      root.removeEventListener('pointerdown', down);
      root.removeEventListener('pointermove', move);
      root.removeEventListener('pointerup', up);
      root.removeEventListener('pointercancel', up);
      root.removeEventListener('pointerleave', leave);
      window.removeEventListener('keydown', key);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      canvas.remove();
      layer.destroy();
      layerRef.current = null;
      latest.current.onLayer?.(null);
      gl = null;
    };
  }, []);

  // The controlled dot.
  const { value, interactive } = props;
  useEffect(() => {
    layerRef.current?.setYou(value ?? null);
  }, [value]);

  // Leaving placement drops the loupe and reticle.
  useEffect(() => {
    if (interactive) return;
    loupeRef.current?.classList.remove('on');
    layerRef.current?.setReticle(null);
  }, [interactive]);

  return (
    <>
      <div
        ref={rootRef}
        className={`field${props.interactive ? ' is-interactive' : ''}${props.className ? ` ${props.className}` : ''}`}
        role={props.interactive ? 'application' : props.children ? 'group' : 'img'}
        aria-roledescription="colour field"
        aria-label={props.label}
        tabIndex={props.interactive ? 0 : -1}
      >
        <div ref={paintRef} className="field-paint-host" />
        <canvas ref={marksRef} className="field-marks" aria-hidden="true" />
        {props.children}
      </div>
      <Loupe ref={loupeRef} />
    </>
  );
}
