import { untrack } from 'svelte';
import { fromStore, get } from 'svelte/store';
import { goto } from '$app/navigation';
import { base } from '$app/paths';
import type { GeoJSONSource } from 'maplibre-gl';
import { archiveTileFetch, hikeCandidates } from '$lib/hike/notables';
import { planForLine } from '$lib/hike/plan';
import { paceKeeper, wholePace } from '$lib/hike/pace';
import { notMoved } from '$lib/hike/not-moved';
import { beginHike, hikeSession } from '$lib/hike/session.svelte';
import { emptyRecorder, UnsavedTrackError } from '$lib/hike/unsaved-track';
import { ActiveHikeError } from '$lib/journal/store';
import { guidance, type Guidance } from '$lib/map/guidance';
import { closeCard } from '$lib/map/info-card';
import type { Landmark } from '$lib/map/landmarks';
import { type Point3 } from '$lib/map/profile';
import { currentRegion, isInRegion, regionAt } from '$lib/map/region';
import { haversineM } from '$lib/map/snap';
import { hhmm, sunset } from '$lib/map/sun';
import { AIM_AHEAD_M, aimPoint, pointGuide, routeToTarget, type TrailNet, type TrailRoute } from '$lib/map/trail-route';
import { dayProgress } from '$lib/map/trip-progress';
import { livePosition } from '$lib/position/live';
import type { RouteStatus } from '$lib/position/route-status';
import { TrackNotReadError, trackState } from '$lib/track/recorder';
import { followCoords, hops } from '$lib/tracks/follow';
import { savedTracks, tracksLoaded, type SavedTrack } from '$lib/tracks/store';
import type { MapHost } from './host';

/** The trip's days, as trip-<region>.geojson holds them. */
export interface TripData { features: { properties: Record<string, unknown>; geometry: { coordinates: number[][] } }[] }

/** The region's files that guidance reads, live: each is null until it has loaded. */
export interface GuideData {
  readonly trip: TripData | null;
  readonly trailNetwork: { id: string; net: TrailNet } | null;
}

/** Why hiking mode did not start: words to show, or a track of the hiker's own to be saved or cleared first. */
export type NoHike = string | { unsaved: true };

/** What the strip shows beside the name. Without a fix there may be only the way into hiking mode. */
export interface GuideInfo {
  headline?: string;
  detail?: string;
  aim?: { lon: number; lat: number };
  /**
   * A followed day or track only: walk it in hiking mode instead. Resolves to why it could not,
   * or null. `cancelled` is asked after the map has been read.
   */
  hike?: (cancelled?: () => boolean) => Promise<NoHike | null>;
}

/** Weak signal must not hold up a start. */
function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('too slow')), ms)));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** The app's own landmarks and the map's along the line; whatever cannot be read soon is left out. */
async function lineCandidates(coords: Point3[], regionId: string) {
  let own: Landmark[] = [];
  try {
    const read = fetch(`${base}/data/landmarks-${regionId}.json`).then(async (r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return ((await r.json()) as { landmarks: Landmark[] }).landmarks;
    });
    own = await within(read, 3000);
  } catch {
    /* the hike goes on without the app's own landmarks */
  }
  try {
    return await within(hikeCandidates(coords, archiveTileFetch(regionId), own, []), 4000);
  } catch (e) {
    console.warn('hike: landmarks', e);
    return hikeCandidates(coords, async () => null, own, []).catch(() => []);
  }
}

/**
 * Leaves the guidance strip for hiking mode on the line being followed, recorded as every hike is
 * (in the Android app). Nothing happens if the guiding was stopped or changed meanwhile.
 */
async function hikeFromGuidance(
  g: Extract<Guidance, { kind: 'day' | 'track' }>,
  coords: Point3[],
  cancelled: () => boolean
): Promise<NoHike | null> {
  let id: string;
  try {
    // Asked before the map is read, which can take a while.
    await emptyRecorder();
    const from = { lon: coords[0][0], lat: coords[0][1] };
    // Outside every region, the one on the map is the better guess than regionAt's default.
    const found = regionAt(from);
    const regionId = (isInRegion(from, found) ? found : get(currentRegion)).id;
    const plan = planForLine(g.kind, g.label, coords, regionId);
    const candidates = await lineCandidates(coords, regionId);
    if (cancelled() || get(guidance) !== g) return null;
    id = await beginHike(plan, { routeId: null, record: true, candidates });
  } catch (e) {
    if (e instanceof UnsavedTrackError) return { unsaved: true };
    console.error('hike: could not start from the guidance', e);
    return notMoved(e) ?? (e instanceof ActiveHikeError ? "You're already on a hike."
      : e instanceof TrackNotReadError ? e.message : "Couldn't start the hike on this device.");
  }
  guidance.set(null);
  try {
    await goto(`${base}/?hike=${encodeURIComponent(id)}`);
  } catch (e) {
    // The hike is under way; only the move to it failed.
    console.error('hike: could not open the hike', e);
  }
  return null;
}

/** Navigate here, and following a trip day or a saved track: the strip's words and the line still to go. */
export function guideOn(host: MapHost, data: GuideData) {
  const guide = fromStore(guidance);
  const saved = fromStore(savedTracks);
  const tracksRead = fromStore(tracksLoaded);
  const live = fromStore(livePosition);
  const track = fromStore(trackState);
  const region = fromStore(currentRegion);

  const session = fromStore(hikeSession);
  // The same pace as the hike under way gives, where there is one; else from today's recording.
  const [ofHike, ofTrack] = [paceKeeper(), paceKeeper()];
  const paceNow = (now: number): number | null => {
    const s = session.current;
    return wholePace((s && ofHike(s.hikeId, s, now)) ?? ofTrack('track', { track: track.current.points }, now));
  };

  /** Follows a saved track, from its start or backwards from its end, as a trip day is followed. */
  function followTrack(t: SavedTrack, reverse = false): void {
    dayStatus = null;
    dayPrev = null;
    dayStatusFix = null;
    guidance.set({ kind: 'track', id: t.id, label: t.name, reverse });
    closeCard();
  }
  let followedTrack = $derived.by(() => {
    const g = guide.current;
    return g?.kind === 'track' ? (saved.current.find((x) => x.id === g.id) ?? null) : null;
  });
  // A followed track that has been deleted is no longer followed. Only once the device has been
  // read: before that every track is absent.
  $effect(() => {
    if (guide.current?.kind === 'track' && tracksRead.current && !followedTrack) untrack(() => guidance.set(null));
  });
  // The line being followed, whichever kind: a trip day's, or a saved track's.
  let followedLine = $derived.by((): Point3[] | null => {
    const g = guide.current;
    if (g?.kind === 'day') {
      const f = data.trip?.features.find((x) => x.properties?.id === g.id && x.geometry.coordinates.length > 1);
      return f ? (f.geometry.coordinates as Point3[]) : null;
    }
    if (g?.kind === 'track') return followedTrack ? followCoords(followedTrack, g.reverse) : null;
    return null;
  });

  /** Follows a trip day: on or off its line, distance, climb and time left. */
  function followDay(id: string, label: string): void {
    dayStatus = null;
    dayPrev = null;
    dayStatusFix = null;
    guidance.set({ kind: 'day', id, label });
    closeCard();
  }

  // The last progress status, so off-route hysteresis and direction carry from fix to fix.
  // Advanced once per fix: other things re-running the progress maths (the pace, as the track
  // grows) must not feed a fix's status back in as its own previous one.
  let dayStatus: RouteStatus | null = null;
  let dayStatusFix: object | null = null;
  let dayPrev: RouteStatus | null = null;
  let dayInfo = $derived.by(() => {
    const g = guide.current;
    const fix = live.current.fix;
    const coords = followedLine;
    if (!g || !fix || !coords) return null;
    const now = Date.now();
    if (fix !== dayStatusFix) {
      dayPrev = dayStatus;
      dayStatusFix = fix;
    }
    const pace = paceNow(now);
    const p = dayProgress({ coords, fix, prev: dayPrev, now, pace });
    if (!p) return null;
    dayStatus = p.status;
    const sun = sunset(new Date(now), fix.lat, fix.lon);
    const late = sun && p.etaS > 0 && now + p.etaS * 1000 > sun.getTime();
    const detail = !sun || !p.detail ? p.detail
      : late ? `${p.detail} · ${pace === null ? 'could run past' : 'after'} sunset (${hhmm(sun)})` : `${p.detail} · sunset ${hhmm(sun)}`;
    const st = p.status.kind === 'rough' ? p.status.prevGood : p.status;
    const along = st && (st.kind === 'on' || st.kind === 'off') ? st.alongM : null;
    return { headline: p.headline, detail, aim: aimPoint(coords, fix, AIM_AHEAD_M, along) };
  });

  // Navigate here's route, worked out again only when the target or the network changes or
  // the hiker has moved 25 m since: fixes arrive every few seconds and the strip should not jitter.
  const ROUTE_AGAIN_M = 25;
  let routeMemo: { key: string; at: [number, number]; route: TrailRoute } | null = null;
  let pointRoute = $derived.by(() => {
    const g = guide.current;
    const fix = live.current.fix;
    const tn = data.trailNetwork;
    if (g?.kind !== 'point' || !fix || !tn || tn.id !== region.current.id) return null;
    const key = `${tn.id}|${g.lon},${g.lat}`;
    const here: [number, number] = [fix.lon, fix.lat];
    if (routeMemo?.key === key && haversineM(here, routeMemo.at) <= ROUTE_AGAIN_M) return routeMemo.route;
    const route = routeToTarget(tn.net, fix, g);
    routeMemo = { key, at: here, route };
    return route;
  });
  let pointInfo = $derived.by(() => {
    const g = guide.current;
    const fix = live.current.fix;
    if (g?.kind !== 'point' || !fix) return null;
    return pointGuide(pointRoute, fix, g, paceNow(Date.now()));
  });

  /** Guides to a point: the strip, a line from the dot, and live position on if it was off. */
  function navigateTo(name: string, lon: number, lat: number): void {
    guidance.set({ kind: 'point', name, lon, lat });
    closeCard();
  }

  // The guide target, for the line: a point, or the end of the day being followed.
  let guideTarget = $derived.by(() => {
    const g = guide.current;
    if (g?.kind === 'point') return [g.lon, g.lat];
    const line = followedLine;
    return line ? line[line.length - 1] : null;
  });
  function guideLine() {
    const line = (basis: string, coordinates: number[][]) => ({
      type: 'Feature' as const, properties: { basis }, geometry: { type: 'LineString' as const, coordinates }
    });
    const route = pointRoute;
    if (route?.kind === 'route') {
      return { type: 'FeatureCollection' as const, features: route.pieces.map((p) => line(p.basis, p.coords.map((c) => [c[0], c[1]]))) };
    }
    const fix = live.current.fix;
    const features = fix && guideTarget ? [line('straight', [[fix.lon, fix.lat], guideTarget])] : [];
    // The gaps in a followed track: nobody recorded what lies between, so they are dashed.
    const g = guide.current;
    if (g?.kind === 'track' && followedTrack) for (const hop of hops(followedTrack, g.reverse)) features.push(line('approximate', hop));
    return { type: 'FeatureCollection' as const, features };
  }
  $effect(() => {
    void live.current.fix;
    void guideTarget;
    void pointRoute;
    if (!host.map || !host.loaded) return;
    (host.map.getSource('guide') as GeoJSONSource | undefined)?.setData(guideLine() as never);
  });

  // One tap, one hike: the map takes a moment to read. A change of guidance is a new tap.
  let starting: { of: Guidance; work: Promise<NoHike | null> } | null = null;
  let hike = $derived.by((): GuideInfo['hike'] => {
    const g = guide.current;
    const coords = followedLine;
    if (!g || g.kind === 'point' || !coords || coords.length < 2) return undefined;
    return (cancelled = () => false) => {
      if (starting?.of === g) return starting.work;
      const work = hikeFromGuidance(g, coords, cancelled).finally(() => {
        if (starting?.work === work) starting = null;
      });
      starting = { of: g, work };
      return work;
    };
  });

  return {
    followTrack, followDay, navigateTo, guideLine,
    /** What the strip says and offers, or null with neither. */
    get info(): GuideInfo | null { return hike ? { ...dayInfo, hike } : (dayInfo ?? pointInfo); },
    /** How far along the day (by id) or the track being followed forwards the hiker is, for a profile's marker. */
    along(kind: 'day' | 'track', id: string): number | null {
      const g = guide.current;
      if (g?.kind !== kind || g.id !== id || (g.kind === 'track' && g.reverse)) return null;
      return dayStatus && 'alongM' in dayStatus ? dayStatus.alongM : null;
    }
  };
}
