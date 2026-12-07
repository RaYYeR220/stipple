import { useEffect, useState } from 'react';
import { reducedMotion } from '../platform';

const easeOut = (k: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, k)), 3);

/**
 * A number that counts from `from` up to `target` over `ms` once `run` is true. Reduced motion, or
 * `run` false: the target at once.
 */
export function useCountUp(target: number, run: boolean, ms = 600, from = 0): number {
  const [shown, setShown] = useState<number | null>(null);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!run || reducedMotion()) return;
    let raf = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - t0) / ms));
      if (k >= 1) {
        setShown(null);
        setDone(true);
        return;
      }
      setShown(from + (target - from) * easeOut(k));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, run, ms, from]);
  if (!run || reducedMotion()) return target;
  if (shown !== null) return shown;
  return done ? target : from;
}

/** True once `ms` have passed since `start` turned true (at once with reduced motion). */
export function useAfter(start: boolean, ms: number): boolean {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!start) return;
    const id = setTimeout(() => setDone(true), reducedMotion() ? 0 : ms);
    return () => clearTimeout(id);
  }, [start, ms]);
  return start && done;
}
