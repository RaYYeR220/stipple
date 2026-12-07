import type { Pt } from '../../shared/field';
import { nameColour } from '../../shared/namer';
import { isLight, loupePlacement } from './geometry';
import { fieldRgb8 } from './renderCPU';

/** How far above the finger the disc sits: further for a fingertip than for a cursor. */
const OFFSET = { touch: 100, mouse: 72 } as const;

/**
 * The loupe: a large swatch of the colour under the finger plus its name, offset above the finger
 * so the finger never hides it. Positioned imperatively (it follows every pointermove).
 */
export class LoupeControl {
  constructor(private readonly el: HTMLElement) {}

  show(cx: number, cy: number, p: Pt, pointerType: string): void {
    const el = this.el;
    const [r, g, b] = fieldRgb8(p.x, p.y);
    el.style.setProperty('--loupe-colour', `rgb(${r} ${g} ${b})`);
    el.dataset.light = isLight(p) ? '1' : '0';
    const name = el.querySelector<HTMLElement>('[data-name]');
    const label = nameColour(p);
    if (name && name.textContent !== label) name.textContent = label;
    const disc = el.querySelector<HTMLElement>('[data-anchor]');
    const anchorY = disc ? disc.offsetTop + disc.offsetHeight / 2 : el.offsetHeight / 2;
    const pos = loupePlacement({
      cx,
      cy,
      w: el.offsetWidth,
      h: el.offsetHeight,
      anchorY,
      offset: pointerType === 'mouse' ? OFFSET.mouse : OFFSET.touch,
      vw: window.innerWidth,
      vh: window.innerHeight,
    });
    el.style.transform = `translate3d(${Math.round(pos.x)}px, ${Math.round(pos.y)}px, 0)`;
    el.classList.add('on');
  }

  hide(): void {
    this.el.classList.remove('on');
  }
}
