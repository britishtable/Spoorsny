/** The heights the phone has given lately: with the recording's points and with each live fix. */
import { fromStore } from 'svelte/store';
import { livePosition } from '../position/live';
import { trackState } from '../track/recorder';
import { fromEllipsoid, type HeightReading } from './height';

/** More than are used, as the live ones and the recorder's come from the same walk. */
const KEPT = 10;

/** Call as a component starts; `list` is oldest first. */
export function phoneReadings(): { readonly list: HeightReading[] } {
  const live = fromStore(livePosition);
  const track = fromStore(trackState);
  let heard: HeightReading[] = [];
  let kept = $state.raw<HeightReading[]>([]);
  $effect(() => {
    const fix = live.current.fix;
    if (fix?.altM === undefined || fix.at === heard.at(-1)?.at) return;
    heard = [...heard, { at: fix.at, accuracy: fix.accuracy, heightM: fix.altM }].slice(-KEPT);
    kept = heard;
  });
  const list = $derived(
    [
      ...track.current.points.slice(-KEPT).flatMap((p) => (p.alt === undefined ? [] : [{ at: p.at, accuracy: p.accuracy, heightM: fromEllipsoid(p.alt) }])),
      ...kept
    ].sort((a, b) => a.at - b.at)
  );
  return { get list() { return list; } };
}
