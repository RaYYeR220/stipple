import type { Ref } from 'react';

/**
 * The loupe's markup: a large disc of the colour under the finger, its name on a pill beneath.
 * `LoupeControl` (loupeControl.ts) moves and fills it on every pointermove.
 */
export function Loupe({ ref }: { ref: Ref<HTMLDivElement> }) {
  return (
    <div className="loupe" ref={ref} aria-hidden="true">
      <div className="loupe-disc" data-anchor>
        <div className="loupe-swatch" />
      </div>
      <div className="loupe-name" data-name />
    </div>
  );
}
