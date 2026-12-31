import { get } from 'svelte/store';
import { clearTrack, flushTrack, trackState, waypoints } from '$lib/track/recorder';
import { hasLine, type TrackPoint } from '$lib/track/track';
import { beforeWrite } from '$lib/journal/db';
import { hikes, hydrate, isLocked, journalLoaded, logHike, updateHike, viewer } from '$lib/journal/store';
import { saDate } from '$lib/journal/sa-date';
import type { Hike, Visibility } from '$lib/data/types';
import { changeHike } from '$lib/hike/change-hike';
import { loadPoints, pointsHere } from '$lib/library/points';
import { newLine, timesOf } from './measure';
import type { ParsedTrack } from './gpx';
import { fromRecording, giveHeights } from './store';

/** "Hike 17 Dec 2026": the day the recording began, in South Africa. */
export function defaultTrackName(points: TrackPoint[]): string {
  const day = new Date(points[0]?.at ?? Date.now());
  return `Hike ${day.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Johannesburg' })}`;
}

async function mapHeights(id: string): Promise<void> {
  try {
    const [{ trackRegion }, { terrainReader }] = await Promise.all([import('./layer'), import('./terrain-reader')]);
    const line = get(hikes).get(id)?.line;
    const region = line ? trackRegion(line) : null;
    if (region) await giveHeights(id, terrainReader(region));
  } catch { /* no terrain to read now: the hike's page reads it */ }
}

export interface SaveRecordingInput {
  name: string;
  /** The route being followed, if any. */
  routeId: string | null;
  /** Left out when no hike form was filled in: the hike is then titled by its day, and only the hiker sees it. */
  visibility?: Visibility;
  /** Left out when the hiker did not change it: as the hike in progress has it, and off for a new one. */
  hideEnds?: boolean;
  /** The hiker turned hiding the ends off. */
  showEndsChosen?: true;
  /** Its map comes before its photos for others; left out when it was not asked. */
  routeFirst?: boolean;
  /** The hike in progress (Start hike), if any: the recording is that hike's, and finishes it. */
  activeHikeId?: string | null;
  /** When that hike ended (ms), if it may be after the last point: the recording was paused then. */
  endedAt?: number;
}

/**
 * The hike that has this line already: it was saved, and the recorder could not be emptied, or the app was closed
 * before it was. Told by when its points were taken, as the line's own times are of its part; where they are not here, by those.
 */
function savedAs(line: ParsedTrack): Hike | undefined {
  const { startedAt, endedAt } = timesOf(line.segments);
  if (startedAt === null) return undefined;
  const here = get(pointsHere);
  return [...get(hikes).values()].find((h) => {
    if (h.deleted || h.line?.source !== 'recorded') return false;
    const points = here.get(h.line.fileId);
    const at = points ? timesOf(points.segments) : h.line;
    return at.startedAt === startedAt && at.endedAt === endedAt;
  });
}

/**
 * Saves the finished recording, with the spots marked while it ran, as a hike with its line, in one write (or, with
 * a hike in progress, gives it the line and finishes it): titled with the name given, dated by its first
 * point, timed by its points. The recorder is emptied once it is saved; if saving fails it is left as it was.
 */
export async function saveRecording(input: SaveRecordingInput): Promise<{ hikeId: string }> {
  await flushTrack();
  const points = get(trackState).points;
  if (!hasLine(points)) throw new Error('nothing recorded');
  const hikeId = await save(input, points);
  try {
    await clearTrack();
  } catch (e) {
    console.warn('track: saved, and still on the recorder', e);
  }
  // The phone's GPS heights wander by tens of metres: the map's, where it can be read now.
  void mapHeights(hikeId);
  return { hikeId };
}

async function save(input: SaveRecordingInput, points: TrackPoint[]): Promise<string> {
  // The hike in progress is looked for among the hikes, which may still be on their way from the device.
  await beforeWrite();
  if (!get(journalLoaded)) await hydrate();
  await loadPoints().catch((e) => console.warn('track: the points here could not be read', e));
  const from = points[0].at;
  const to = points[points.length - 1].at;
  const marks = get(waypoints).filter((w) => w.at >= from && w.at <= to);
  const name = input.name.trim() || defaultTrackName(points);
  const recorded = fromRecording(points, marks, name);
  const ends = {
    ...(input.hideEnds === undefined ? {} : { hideEnds: input.hideEnds }), ...(input.showEndsChosen ? { showEndsChosen: true as const } : {})
  };
  // Saved again, it would be the same walk twice.
  const already = savedAs(recorded);
  const lead = input.routeFirst === undefined ? {} : { routeFirst: input.routeFirst };
  if (already) {
    // What the hiker answered this time is what they want; with no form there is no answer.
    if (input.visibility !== undefined && !isLocked(already, get(viewer))) {
      // The form comes filled in with the day's name: left so, it is no answer.
      const typed = input.name.trim();
      await changeHike(already, {
        visibility: input.visibility, ...lead, ...ends, ...(typed && typed !== defaultTrackName(points) ? { title: typed } : {})
      });
    }
    return already.id;
  }
  const active = input.visibility !== undefined && input.activeHikeId ? get(hikes).get(input.activeHikeId) : undefined;
  if (active && !active.deleted && active.finishedAt === null && !active.line && !isLocked(active, get(viewer))) {
    // Never finished before it began: the recording may have started first.
    const end = Math.max(to, input.endedAt ?? to, active.startedAt === null ? to : Date.parse(active.startedAt));
    await updateHike(active.id, {
      finishedAt: new Date(end).toISOString(), visibility: input.visibility, ...lead,
      ...ends,
      ...(active.routeId === null && !active.title.trim() ? { title: name } : {})
    }, newLine(active.id, recorded, 'recorded'));
    return active.id;
  }
  const id = crypto.randomUUID();
  await logHike({
    id, routeId: input.routeId, title: name, notes: '',
    date: saDate(from), startedAt: new Date(from).toISOString(), finishedAt: new Date(to).toISOString(),
    visibility: input.visibility ?? 'PRIVATE', hideEnds: input.hideEnds, ...lead
  }, newLine(id, recorded, 'recorded'));
  return id;
}
