/** One clock for all that says how long a hike has been going, so that no two places say different times. */
import { readable } from 'svelte/store';
import { formatDuration } from '../map/trip-progress';

export const hikeClock = readable(Date.now(), (set) => {
  const tick = () => set(Date.now());
  tick();
  const timer = setInterval(tick, 15_000);
  // Back from the background the timer may have been frozen.
  const shown = () => document.visibilityState === 'visible' && tick();
  document.addEventListener('visibilitychange', shown);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', shown);
  };
});

/** The time since the hike began, rests and pauses in it, as its summary says it once finished. */
export const elapsedWords = (startedAt: number, now: number): string => formatDuration((now - startedAt) / 1000);
