import { useState } from 'react';
import type { SlotResult, TodayResponse } from '../../../shared/types';
import { api } from '../../api';
import { store } from '../../platform';
import { Round } from '../Round';
import { SLOTS, formatSeen, nextOpen, parseSeen } from '../progress';

const seenKey = (day: number) => `seen:${day}`;

/** The day's five cues in order: place, reveal, next. Pre-filled slots reveal as they come up. */
export function Daily({ today, onFinished }: { today: TodayResponse; onFinished: () => void }) {
  const day = today.day;
  const [results, setResults] = useState<(SlotResult | null)[]>(today.results);
  const [seen, setSeen] = useState(() => parseSeen(store.get(seenKey(day))));
  const [slot, setSlot] = useState(() => nextOpen(today.results, seen));
  const [hinted] = useState(() => store.get('hinted') === '1');

  const cue = today.cues[slot];
  if (!cue) return null;
  const r = results[slot] ?? null;
  const prefilled = r && r.via !== 'play' ? r : null;
  const after = new Set(seen).add(slot);
  const following = nextOpen(results, after, slot + 1);

  const next = () => {
    store.set(seenKey(day), formatSeen(after));
    setSeen(after);
    if (following >= SLOTS) onFinished();
    else setSlot(following);
  };

  return (
    <Round
      key={cue.id}
      cue={cue}
      meta={`${slot + 1} / ${SLOTS}`}
      hint={
        slot === 0 && !hinted ? (
          <>
            Drop a dot where <em>{cue.text}</em> lives
          </>
        ) : null
      }
      scope="today's players"
      canPlay={today.loggedIn}
      prefilled={prefilled}
      liveDay={day}
      lock={async (p) => {
        const res = await api.guess({ day, slot, x: p.x, y: p.y });
        store.set('hinted', '1');
        setResults((rs) => rs.map((x, k) => (k === slot ? res.result : x)));
        return res;
      }}
      nextLabel={following >= SLOTS ? 'See your palette' : 'Next cue'}
      onNext={next}
    />
  );
}
