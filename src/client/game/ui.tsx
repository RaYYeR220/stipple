import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { sound } from '../audio';
import { navigate } from '../platform';
import { fieldHex } from '../../shared/field';
import type { Pt } from '../../shared/field';
import type { CuePublic } from '../../shared/types';
import { TODAY_LINK, creditText } from './text';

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

/** Under the top bar of an earlier day's post: what its dots count for, and the way to today's post. */
export function EarlierDay({ note, url }: { note: string; url: string | null }) {
  return (
    <div className="earlier">
      <p>{note}</p>
      {url ? (
        <button type="button" className="link earlier-link" aria-label="Open today’s palette" onClick={() => navigate(url)}>
          <span>{TODAY_LINK}</span>
        </button>
      ) : null}
    </div>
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

/** Sound on or off (remembered). A plain speaker glyph, no tile. */
export function SoundToggle() {
  const [muted, setMuted] = useState(sound.muted);
  useEffect(() => sound.watch(setMuted), []);
  return (
    <button
      type="button"
      className="btn btn-quiet bar-sound"
      aria-pressed={!muted}
      aria-label={muted ? 'Sound off. Turn sound on' : 'Sound on. Turn sound off'}
      onClick={() => sound.setMuted(!muted)}
    >
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 7h2.5L9 4v10l-3.5-3H3z" fill="currentColor" stroke="none" />
        {muted ? <path d="M12 7l4 4M16 7l-4 4" /> : <path d="M11.5 6.5a3.5 3.5 0 0 1 0 5M13.5 4.5a6.4 6.4 0 0 1 0 9" />}
      </svg>
    </button>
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
