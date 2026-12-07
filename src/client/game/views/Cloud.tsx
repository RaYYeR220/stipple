import { useEffect, useRef } from 'react';
import { wrapX } from '../../../shared/field';
import type { Pt } from '../../../shared/field';
import { lutCss } from '../../painting/lut';
import { cloudFrame } from '../cloudFrame';

/** Vertical stretch of a cloud relative to its hue span (the field is wider than it is tall). */
const ASPECT = 1.6;

const delta = (a: number, b: number) => wrapX(a - b + 0.5) - 0.5;

/**
 * One cue's crowd as a small cloud: the dots (windows onto the field), the target with its double
 * ring, and the player's dot ringed in white, all inside one frame fitted to them.
 */
export function Cloud({ target, guess, crowd }: { target: Pt; guess: Pt | null; crowd: Pt[] | null }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const draw = () => {
      const w = cv.clientWidth;
      const h = cv.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const f = cloudFrame(target, guess, crowd ?? [], (h / w) * ASPECT);
      const map = (p: Pt): [number, number] => [
        w / 2 + ((delta(p.x, target.x) - f.cx) / f.sx) * w,
        h / 2 + ((p.y - target.y - f.cy) / f.sy) * h,
      ];
      for (const p of crowd ?? []) {
        const [x, y] = map(p);
        ctx.fillStyle = lutCss(p.x, p.y);
        ctx.beginPath();
        ctx.arc(x, y, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
      const [tx, ty] = map(target);
      ctx.fillStyle = lutCss(target.x, target.y);
      ctx.beginPath();
      ctx.arc(tx, ty, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = '#fff';
      ctx.beginPath();
      ctx.arc(tx, ty, 4.4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#121110';
      ctx.beginPath();
      ctx.arc(tx, ty, 5.6, 0, Math.PI * 2);
      ctx.stroke();
      if (guess) {
        const [x, y] = map(guess);
        ctx.fillStyle = lutCss(guess.x, guess.y);
        ctx.beginPath();
        ctx.arc(x, y, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#fff';
        ctx.beginPath();
        ctx.arc(x, y, 3.9, 0, Math.PI * 2);
        ctx.stroke();
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(18,17,16,.6)';
        ctx.beginPath();
        ctx.arc(x, y, 5, 0, Math.PI * 2);
        ctx.stroke();
      }
    };
    const ro = new ResizeObserver(draw);
    ro.observe(cv);
    return () => ro.disconnect();
  }, [target, guess, crowd]);

  return <canvas ref={ref} className="cl-cv" aria-hidden="true" />;
}
