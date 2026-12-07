import { useEffect, useState } from 'react';
import type { FreshResponse } from '../../../shared/types';
import { api, errorText } from '../../api';
import { toast } from '../../platform';
import type { View } from '../App';
import { Round } from '../Round';
import { Notice } from '../ui';

/** Fresh cues: community cues not yet on a palette, one after another. These dots build their crowds. */
export function Fresh({ go }: { go: (v: View) => void }) {
  const [data, setData] = useState<FreshResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  const [confirm, setConfirm] = useState(false);

  useEffect(() => {
    let live = true;
    api
      .fresh()
      .then((d) => {
        if (live) setData(d);
      })
      .catch((e: unknown) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [turn]);

  const next = () => {
    setConfirm(false);
    setData(null);
    setTurn((t) => t + 1);
  };

  const flag = async (cueId: string) => {
    try {
      await api.flag(cueId);
      toast('Flagged. Moderators will take a look.');
      next();
    } catch (e) {
      toast(errorText(e));
    }
  };

  if (error) return <Notice>{error}</Notice>;
  if (!data) return <div className="loading" aria-busy="true" />;
  if (!data.cue) {
    return (
      <Notice
        action={
          <div className="actions">
            <button type="button" className="btn btn-primary btn-block" onClick={() => go('give')}>
              Leave a cue
            </button>
            <button type="button" className="btn btn-secondary btn-block" onClick={() => go('atlas')}>
              Open the Atlas
            </button>
          </div>
        }
      >
        You’ve read every fresh cue for now. New ones arrive as players leave them.
      </Notice>
    );
  }

  const cue = data.cue;
  return (
    <Round
      key={cue.id}
      cue={cue}
      meta={data.remaining > 0 ? `${data.remaining} more` : 'last one'}
      tools={
        confirm ? (
          <span className="flag-confirm">
            <button type="button" className="btn btn-quiet btn-small" onClick={() => void flag(cue.id)}>
              Flag it
            </button>
            <button type="button" className="btn btn-quiet btn-small" onClick={() => setConfirm(false)}>
              Cancel
            </button>
          </span>
        ) : (
          <button type="button" className="btn btn-quiet btn-small" onClick={() => setConfirm(true)} aria-label="Flag this cue for moderators">
            Flag
          </button>
        )
      }
      scope="players"
      canPlay
      lock={(p) => api.freshGuess({ cueId: cue.id, x: p.x, y: p.y })}
      nextLabel={data.remaining > 0 ? 'Next fresh cue' : 'Done'}
      onNext={data.remaining > 0 ? next : () => go('home')}
    />
  );
}
