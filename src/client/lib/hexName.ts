import { hexToOklab } from '../../shared/colour';
import { FIELD, wrapX } from '../../shared/field';
import type { Pt } from '../../shared/field';
import { nameColour } from '../../shared/namer';

/**
 * The field point a field colour came from. A colour on the field keeps its OKLCH lightness and hue,
 * so this is a direct inverse (no search); good enough to name it.
 */
export function pointOfHex(hex: string): Pt {
  const [L, a, b] = hexToOklab(hex);
  const h = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  const y = (FIELD.L_TOP - L) / (FIELD.L_TOP - FIELD.L_BOTTOM);
  return { x: wrapX((h - FIELD.HUE0) / 360), y: Math.min(1, Math.max(0, y)) };
}

/** The namer's name for a field colour given as hex ("deep teal"). */
export function nameOfHex(hex: string): string {
  try {
    return nameColour(pointOfHex(hex));
  } catch {
    return 'a colour';
  }
}
