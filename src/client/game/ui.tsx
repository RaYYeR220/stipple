import type { ReactNode } from 'react';
import { fieldHex } from '../../shared/field';
import type { Pt } from '../../shared/field';
import type { CuePublic } from '../../shared/types';
import { creditText } from './text';

/** A small round swatch of a field point. Decorative: the colour name always sits beside it as text. */
export function Swatch({ pt, target = false }: { pt: Pt; target?: boolean }) {
  return <span className={`sw${target ? ' sw-target' : ''}`} style={{ background: fieldHex(pt) }} aria-hidden="true" />;
}

/** "house cue", or the author's snoovatar and "cue by u/name". */
export function Credit({ cue }: { cue: CuePublic }) {
  const avatar = cue.source === 'community' ? cue.author?.avatarUrl : undefined;
  return (
    <span className="credit">
      {avatar ? <img className="avatar" src={avatar} alt="" width={20} height={20} /> : null}
      <span>{creditText(cue)}</span>
    </span>
  );
}

/** The top bar: back (when there is somewhere to go back to), a title, and an optional right slot. */
export function Bar({ title, sub, onBack, right }: { title: string; sub?: string | undefined; onBack?: (() => void) | undefined; right?: ReactNode }) {
  return (
    <header className="bar">
      {onBack ? (
        <button type="button" className="btn btn-quiet bar-back" onClick={onBack}>
          <span aria-hidden="true">‹</span> Back
        </button>
      ) : null}
      <h1 className="bar-title">
        {title}
        {sub ? <span className="bar-sub"> {sub}</span> : null}
      </h1>
      {right ? <div className="bar-right">{right}</div> : null}
    </header>
  );
}

export function Notice({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="notice" role="status">
      <p>{children}</p>
      {action}
    </div>
  );
}
