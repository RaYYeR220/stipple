import type { ReactNode } from 'react';
import { fieldHex } from '../../shared/field';
import type { Pt } from '../../shared/field';
import type { CuePublic } from '../../shared/types';
import { creditText } from './text';

/** A small round swatch of a field point. Decorative: the colour name always sits beside it as text. */
export function Swatch({ pt, target = false }: { pt: Pt; target?: boolean }) {
  return <span className={`sw${target ? ' sw-target' : ''}`} style={{ background: fieldHex(pt) }} aria-hidden="true" />;
}

/** "house cue", or the author's snoovatar (or initial) and "cue by u/name". */
export function Credit({ cue }: { cue: CuePublic }) {
  const author = cue.source === 'community' ? cue.author : undefined;
  return (
    <span className="credit">
      {author?.avatarUrl ? (
        <img className="avatar" src={author.avatarUrl} alt="" width={18} height={18} />
      ) : author ? (
        <span className="avatar is-initial" aria-hidden="true">
          {author.name.charAt(0).toUpperCase()}
        </span>
      ) : null}
      <span>{creditText(cue)}</span>
    </span>
  );
}

/**
 * The top bar. Home screens carry the wordmark; the others a Back button and their title. `right`
 * holds the day, the progress or a Mod desk link.
 */
export function Bar({ title, onBack, right }: { title?: string | undefined; onBack?: (() => void) | undefined; right?: ReactNode }) {
  return (
    <header className="bar">
      {onBack ? (
        <button type="button" className="btn btn-quiet bar-back" onClick={onBack}>
          <span aria-hidden="true">‹</span> Back
        </button>
      ) : null}
      {title ? <h1 className="bar-title display">{title}</h1> : <h1 className="wm display">Stipple</h1>}
      {right ? <div className="bar-right">{right}</div> : null}
    </header>
  );
}

/** Five pips (played, current, to come) and "2 of 5". */
export function Pips({ at, done }: { at: number; done: readonly boolean[] }) {
  return (
    <span className="prog">
      <span className="pips" aria-hidden="true">
        {done.map((d, k) => (
          <i key={k} className={`pip${d ? ' is-done' : k === at ? ' is-now' : ''}`} />
        ))}
      </span>
      <span>
        {at + 1} of {done.length}
      </span>
    </span>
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
