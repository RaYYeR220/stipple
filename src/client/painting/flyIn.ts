import type { Pt } from '../../shared/field';
import { lutCss } from './lut';
import type { Painting } from './Painting';

export const FLY_MS = 700;
export const FLY_STAGGER_MS = 90;
export const FLY_EASE = 'cubic-bezier(.16,1,.3,1)';

/**
 * "You leave your mark": each of the player's dots leaves its swatch (FLIP: a fixed copy animated
 * from the swatch's box to its place in the painting) and lands there with a small ripple.
 * Reduced motion: no flight, the dots simply appear. Returns a cancel.
 */
export function flyIn(
  flights: { from: Element; to: Pt }[],
  painting: Painting,
  opts: { reduced: boolean; onLand?: () => void; onDone?: () => void },
): () => void {
  const copies: HTMLElement[] = [];
  const anims: Animation[] = [];
  let left = flights.length;
  const landed = () => {
    left -= 1;
    if (left === 0) opts.onDone?.();
  };
  if (opts.reduced || typeof Element.prototype.animate !== 'function') {
    for (const f of flights) painting.land(f.to);
    left = 0;
    opts.onDone?.();
    return () => {};
  }
  flights.forEach((f, k) => {
    const a = f.from.getBoundingClientRect();
    const [tx, ty] = painting.clientPoint(f.to);
    const copy = document.createElement('i');
    copy.className = 'fly';
    copy.setAttribute('aria-hidden', 'true');
    copy.style.background = lutCss(f.to.x, f.to.y);
    document.body.appendChild(copy);
    copies.push(copy);
    const anim = copy.animate(
      [
        { transform: `translate(${a.left + a.width / 2}px, ${a.top + a.height / 2}px) scale(1)` },
        { transform: `translate(${tx}px, ${ty}px) scale(0.85)` },
      ],
      { duration: FLY_MS, delay: k * FLY_STAGGER_MS, easing: FLY_EASE, fill: 'forwards' },
    );
    anims.push(anim);
    anim.onfinish = () => {
      painting.land(f.to);
      opts.onLand?.();
      copy.remove();
      landed();
    };
  });
  return () => {
    for (const a of anims) {
      a.onfinish = null;
      a.cancel();
    }
    for (const c of copies) c.remove();
  };
}
