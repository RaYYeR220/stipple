import { useState } from 'react';
import type { ReactNode } from 'react';
import type { SlotResult, TodayResponse } from '../../../shared/types';
import { api } from '../../api';
import { store } from '../../platform';
import { Round } from '../Round';
import { SLOTS, formatSeen, nextOpen, parseSeen } from '../progress';
import { EARLIER_NOTE, isEarlier, playersScope } from '../text';
import { Bar, EarlierDay, Pips, SoundToggle } from '../ui';

const seenKey = (day: number) => `seen:${day}`;

/**
 * The day's five cues in order: place, reveal, next. Pre-filled slots reveal as they come up. It
 * carries its own top bar, whose pips follow the slot.
 */
export function Daily({ today, onFinished, barExtra }: { today: TodayResponse; onFinished: () => void; barExtra?: ReactNode }) {
  const day = today.day;
  const earlier = isEarlier(today);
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

  const done = results.map((x, k) => x !== null && (x.via === 'play' || seen.has(k)));
  return (
    <>
      <Bar
        right={
          <>
            {barExtra}
            <Pips at={slot} done={done} />
            <SoundToggle />
          </>
        }
      />
      {earlier ? <EarlierDay note={EARLIER_NOTE} url={today.todayPostUrl} /> : null}
      <main className="view">
        <Round
          key={cue.id}
          cue={cue}
          hint={slot === 0 && !hinted}
          scope={playersScope(earlier)}
          closed={earlier}
          canPlay={today.loggedIn}
          prefilled={prefilled}
          liveDay={day}
          lock={async (p) => {
            const res = await api.guess({ day, slot, x: p.x, y: p.y });
            store.set('hinted', '1');
            setResults((rs) => rs.map((x, k) => (k === slot ? res.result : x)));
            return res;
          }}
          nextLabel={
            following >= SLOTS ? (
              'See your palette'
            ) : (
              <>
                Next <small>{following + 1} of 5</small>
              </>
            )
          }
          onNext={next}
        />
      </main>
    </>
  );
}
