import type { Ref } from 'react';

/**
 * The loupe's markup: a name tag over a large disc of the colour under the finger, with a
 * crosshair. `LoupeControl` (loupeControl.ts) moves and fills it on every pointermove.
 */
export function Loupe({ ref }: { ref: Ref<HTMLDivElement> }) {
  return (
    <div className="loupe" ref={ref} aria-hidden="true">
      <div className="loupe-name" data-name />
      <div className="loupe-disc" data-anchor>
        <div className="loupe-swatch" />
        <span className="loupe-cross" />
      </div>
    </div>
  );
}
