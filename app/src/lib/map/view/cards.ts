import { tick } from 'svelte';
import { derived, get, type Readable } from 'svelte/store';
import { noticeState } from '$lib/data/notices';
import { noticeChips } from '$lib/map/card-shape';
import type { MapGeoJSONFeature } from 'maplibre-gl';
import { base } from '$app/paths';
import { climb, dayDistance } from '$lib/data/multi-day';
import { lineEnd, lineStart } from '$lib/map/guidance';
import { drivingUrl, openExternal, trailheadCard, trailheadPlace, type TrailheadEntry } from '$lib/data/trailheads';
import { currentRouteId } from '$lib/data/former-ids';
import { routeTitles } from '$lib/friends/route-titles';
import { saDate } from '$lib/journal/sa-date';
import { dayOf, timeOf, titleOf } from '$lib/library/list';
import { pageOfLine } from '$lib/library/pages';
import { kindOfLine, ownHikes } from '$lib/library/store';
import { featureInfo } from '$lib/map/feature-info';
import { closeCard, infoCard, showCard, type Card, type Chip } from '$lib/map/info-card';
import { landmarkFor, landmarkPopup, type LandmarkPopup } from '$lib/map/landmarks';
import { placeCard, type PlaceEntry, type PlaceHit } from '$lib/map/places';
import { alsoOn, legNear, networkSummary, tripSummary } from '$lib/map/network';
import { joinedProfile, profilePoints, walkedAlongM, type Point3 } from '$lib/map/profile';
import { trailAnswers, type TapDecision, type TapHit } from '$lib/map/tap-pick';
import { whatsHere } from '$lib/map/whats-here';
import { deleteWaypoint, noteWaypoint, waypoints, type Waypoint } from '$lib/track/recorder';
import { profileStretches, savedTracks, setTrackVisible, trackFacts, type SavedTrack } from '$lib/tracks/store';
import type { guideOn } from './guide.svelte';
import type { hikesOn } from './hikes.svelte';
import type { MapHost } from './host';
import type { regionDataOn } from './region-data.svelte';

export type Leg = { properties: Record<string, unknown> | null; geometry: { type: string; coordinates: number[][] } };

/** The summary of a place with no write-up: said, so an empty card is not read as a fault. */
const NOTHING_PUBLISHED = 'Nothing published about this place was found when the map was made.';

/** A key fact as a chip; nothing for a fact there is not. */
const fact = (label: string, value: string | null | undefined, tone?: Chip['tone']): Chip[] =>
  value ? [{ label, value, ...(tone && { tone }) }] : [];

/** The line of the hiker's own that stands out on the map: the one whose card is open. */
export const chosenLine: Readable<string | null> = derived(infoCard, ($card) => $card?.lineId ?? null);

type Parts = {
  data: ReturnType<typeof regionDataOn>;
  /** A route's title by its id, for a place's route links; undefined for a route the map has not got. */
  routeTitle: (id: string) => string | undefined;
  guide: ReturnType<typeof guideOn>;
  openDays: ReturnType<typeof hikesOn>;
  /** Opens a route's preview. */
  select: (routeId: string) => void;
  /** Moves the map to a spot, `dz` levels closer. */
  zoomTo: (at: [number, number], dz: number) => void;
  /** Opens a photo on its hike's page. */
  openPhoto: (photoId: string) => void;
};

/** The card each thing on the map opens when it is tapped: what it is, and what can be done with it. */
export function cardsOn(host: MapHost, { data, guide, openDays, routeTitle, select, zoomTo, openPhoto }: Parts) {
  /**
   * Opens the card in the panel, and moves the map only if the tapped spot is then out of sight:
   * on a phone the panel opens for the card, which makes the map shorter.
   */
  async function open(card: Card): Promise<void> {
    // A card not picked from the list is about something else (a search pick, a marked spot, a
    // track shown): the list goes, or closing the card would bring back an old one.
    if (!picking) whatsHere.set(null);
    showCard(card);
    if (!host.map || !card.at) return;
    await tick();
    // A region switch while waiting takes the map, or the card, away.
    if (!host.map || !card.at) return;
    host.map.resize();
    const p = host.map.project(card.at);
    const { clientWidth: w, clientHeight: h } = host.map.getContainer();
    // Clear of the toolbar at the top and of the edges.
    if (p.x < 32 || p.x > w - 32 || p.y < 96 || p.y > h - 40) host.map.easeTo({ center: card.at, duration: 300 });
  }

  /**
   * A tap on a drawn route that is in the region's network also says, for the leg tapped:
   * what it is, how long, how it was placed, where it goes and what shares it. The route
   * itself is selected by the same tap, as any route's is, so its preview is under the card with
   * its notes and the way to its page; the card adds only what is true of this one leg. A guide route with no leg in the network gets no card.
   */
  function openLegCard(routeId: string, at: [number, number], under: string[]) {
    const legs = (data.network?.id === host.region.id ? data.network.data.features : []) as Leg[];
    const f = legNear(legs, routeId, at);
    if (!f) return;
    const s = networkSummary(f as never);
    // Named routes often share a path: say which others this stretch is part of.
    const here = under.map((id) => legNear(legs, id, at)).map((x) => String(x?.properties?.name ?? ''));
    const others = alsoOn(here.filter(Boolean), s.title);
    const geom = f.geometry;
    const [a, b] = [lineStart(geom), lineEnd(geom)];
    const props = (f.properties ?? {}) as Record<string, string>;
    const coords = geom.type === 'LineString' ? (geom.coordinates as Point3[]) : [];
    void open({
      routeId,
      title: s.title, at,
      // A note may be a warning: it is the summary, in sight, never folded.
      summary: s.note ?? undefined,
      chips: [
        // A closure published on the site (notices.json) comes first, as a warning.
        ...noticeChips(get(noticeState).file.notices, routeId),
        ...fact('Distance', s.distance),
        ...fact('Climb', s.climb),
        ...fact('Difficulty', s.difficulty),
        ...fact('Also part of', others.join(', ')),
        ...fact('Line', s.basis, 'muted')
      ],
      profile: coords.length > 1 && coords.every((c) => c.length > 2) ? { points: profilePoints(coords) } : undefined,
      sources: s.links.length ? s.links : undefined,
      actions: [
        ...(b ? [{ label: `To ${props.to ?? 'the end'}`, tone: 'primary' as const, run: () => guide.navigateTo(props.to ?? s.title, b[0], b[1]) }] : []),
        ...(a ? [{ label: `To ${props.from ?? 'the start'}`, run: () => guide.navigateTo(props.from ?? s.title, a[0], a[1]) }] : [])
      ]
    });
  }

  /** A landmark's card: its write-up in the shape, and Navigate here. */
  function landmarkCard(pop: LandmarkPopup, [lon, lat]: [number, number], sub = pop.sub): Card {
    return {
      title: pop.title, sub,
      summary: pop.summary ?? NOTHING_PUBLISHED,
      chips: pop.chips.length ? pop.chips : undefined,
      sections: pop.sections.length ? pop.sections : undefined,
      sources: pop.sources, at: [lon, lat],
      ...(pop.landmarkId && { landmarkId: pop.landmarkId }),
      actions: [{ label: 'Navigate here', tone: 'primary', run: () => guide.navigateTo(pop.title, lon, lat) }]
    };
  }

  function showLandmark(f: MapGeoJSONFeature): void {
    const [lon, lat] = (f.geometry as GeoJSON.Point).coordinates;
    const props = f.properties ?? {};
    const kind = props.kind ?? (f.layer.id.startsWith('peaks') ? 'peak' : null);
    const entry = data.landmarks.id === host.region.id ? landmarkFor(data.landmarks.list, { name: props.name, lon, lat, kind }) : null;
    void open(landmarkCard(landmarkPopup(entry, { name: props.name, ele: props.ele, kind, subtype: props.subtype }), [lon, lat]));
  }

  /** A trailhead tapped: where to start, Navigate here (driving), and the way to the place that holds its gates and fees. */
  function showTrailhead(t: TrailheadEntry): void {
    const list = data.places.id === host.region.id ? data.places.list : [];
    const place = trailheadPlace(t, list);
    void open({
      ...trailheadCard(t, place, new Date()),
      actions: [
        // A trailhead is driven to: the phone's maps app, not the on-foot guidance line.
        { label: 'Navigate here', tone: 'primary', run: () => openExternal(drivingUrl(t.lat, t.lon)) },
        ...(place ? [{ label: `See ${place.name}`, run: () => showPlace(place, [t.lon, t.lat], list) }] : [])
      ]
    });
  }

  /** What a line of the hiker's own is called, and its day when it is a hike's: as the lists have them. */
  function lineName(t: SavedTrack): { title: string; day?: string } {
    if (kindOfLine(t.id) !== 'hike') return { title: t.name };
    const hike = get(ownHikes).find(({ line }) => line?.id === t.id)?.hike;
    // Its hike is still to be made: the recording's own.
    if (!hike) return { title: t.name, day: dayOf(t.startedAt === null ? null : saDate(t.startedAt)) };
    const routeId = hike.routeId === null ? null : currentRouteId(hike.routeId);
    return { title: titleOf(hike, routeId === null ? null : (routeTitle(routeId) ?? get(routeTitles)(routeId))), day: dayOf(hike.date) };
  }

  /** The card of a hike's line or a route to follow: what it is, its height profile, and what can be done with it. */
  function openTrackCard(t: SavedTrack, at?: [number, number]): void {
    const stretches = profileStretches(t);
    const own = get(ownHikes).find((o) => o.line?.id === t.id);
    // A hike's time is the one its page says.
    const figures = { ...trackFacts(t), ...(own ? { time: timeOf({ ...own, line: t }) } : {}) };
    const page = pageOfLine(base, t.id);
    const { title, day } = lineName(t);
    void open({
      title, sub: day ? `${day} · ${figures.distance}` : 'Route to follow', at, lineId: t.id,
      chips: [...fact('Distance', day ? null : figures.distance), ...fact('Climb', figures.climb), ...fact('Time', figures.time)],
      profile: t.ascentM !== null ? { points: joinedProfile(stretches).points, markerM: walkedAlongM(stretches, guide.along('track', t.id)) } : undefined,
      link: page ? { href: page, label: 'Details' } : undefined,
      actions: [
        { label: day ? 'Follow again' : 'Follow', tone: 'primary', run: () => guide.followTrack({ ...t, name: title }) },
        { label: 'Hide', run: () => { closeCard(); void setTrackVisible(t.id, false); } }
      ]
    });
  }

  /** A path, river or cliff, as featureInfo says it. */
  function showInfo(info: { title: string; summary?: string; chips: Chip[] }, at: { lng: number; lat: number }): void {
    void open({ ...info, at: [at.lng, at.lat] });
  }

  function tripDayEnd(id: string): number[] | null {
    const f = data.trip?.features.find((x) => x.properties?.id === id && x.geometry.coordinates.length > 1);
    return f ? f.geometry.coordinates[f.geometry.coordinates.length - 1] : null;
  }

  function showWaypoint(w: Waypoint, where: string | null = null): void {
    const t = new Date(w.at);
    const when = `${t.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
    void open({
      title: w.note || 'Marked spot', at: [w.lon, w.lat],
      chips: [...fact('Marked', when), ...fact('Where', where, 'muted')],
      edit: { value: w.note, placeholder: 'Add a note: water, cairns, a good bivvy…', save: (v) => { void noteWaypoint(w.id, v.trim()); closeCard(); } },
      actions: [
        { label: 'Navigate here', tone: 'primary', run: () => guide.navigateTo(w.note || 'Marked spot', w.lon, w.lat) },
        { label: 'Delete', tone: 'danger', run: () => { void deleteWaypoint(w.id); closeCard(); } }
      ]
    });
  }

  /** A day line tapped: the day's figures (its published distance where there is one) and its profile. */
  function openDayCard(n: number, at: [number, number]): void {
    const shown = openDays.shown;
    const f = openDays.days?.features.find((x) => x.properties.routeId === shown?.routeId && x.properties.day === n);
    const d = shown?.hike.dayList.find((x) => x.day === n);
    if (!shown || !f || !d) return;
    const c = f.geometry.coordinates;
    const [start, end] = [c[0], c[c.length - 1]];
    const dist = dayDistance(d);
    void open({
      title: `Day ${n}: ${d.from} to ${d.to}`,
      chips: [
        ...fact('Distance', dist.text),
        ...fact('Climb', climb(d.ascentM, d.published !== null)),
        ...fact('Approximate line', d.basis === 'approximate' ? 'a guess at the way, not a mapped path' : null, 'warn'),
        ...fact('Sleep', d.sleep?.name),
        ...fact('Distance published by', dist.published?.title, 'muted')
      ],
      profile: c.every((p) => p.length > 2) ? { points: profilePoints(c as Point3[]) } : undefined,
      at,
      actions: [
        { label: `To ${d.to}`, tone: 'primary', run: () => guide.navigateTo(d.to, end[0], end[1]) },
        { label: `To ${d.from}`, run: () => guide.navigateTo(d.from, start[0], start[1]) }
      ]
    });
  }

  /** A night, a waypoint or a warning of the open hike tapped: what it is, and Navigate here. */
  function openHikeMark(p: Record<string, unknown>, [lon, lat]: [number, number]): void {
    const kind = String(p.kind ?? '');
    if (kind === 'night') {
      // The night's place is a landmark with its own write-up: its card, as a tap on the landmark gives.
      const name = String(p.name ?? '').replace(/^Night \d+ · /, '');
      const entry = data.landmarks.id === host.region.id ? landmarkFor(data.landmarks.list, { name, lon, lat, kind: 'hut' }) : null;
      const pop = landmarkPopup(entry, { name, kind: entry?.kind ?? 'hut' });
      void open(landmarkCard(pop, [lon, lat], String(p.name ?? '')));
      return;
    }
    const name = String(p.name ?? 'Waypoint');
    void open({
      title: name,
      sub: kind === 'warning' ? "Warning, in the walker's words" : "Waypoint, in the walker's words",
      chips: kind === 'warning' ? fact('Warning', 'Marked as a warning by the walker who recorded this hike.', 'warn') : undefined,
      at: [lon, lat],
      actions: [{ label: 'Navigate here', tone: 'primary', run: () => guide.navigateTo(name, lon, lat) }]
    });
  }

  /** A day of the trip: its distance, climb and what to know. */
  function tripDay(f: MapGeoJSONFeature, at: [number, number]): void {
    const t = tripSummary(f as never);
    const dayId = String(f.properties?.id);
    const end = tripDayEnd(dayId) ?? lineEnd(f.geometry as never);
    const whole = data.trip?.features.find((x) => x.properties?.id === dayId && x.geometry.coordinates.length > 1);
    const along = guide.along('day', dayId);
    void open({
      title: t.title, at,
      // The note may be a warning: it is the summary, in sight, never folded.
      summary: t.note ?? undefined,
      chips: [
        ...fact('Distance', t.distance),
        ...fact('Climb', t.climb),
        ...fact('Water', t.water, 'muted'),
        ...fact('Streams', t.streams, 'muted'),
        ...fact('Line from', t.source, 'muted')
      ],
      profile: whole ? { points: profilePoints(whole.geometry.coordinates as Point3[]), markerM: along } : undefined,
      actions: [
        { label: 'Follow this day', tone: 'primary', run: () => guide.followDay(String(f.properties?.id), t.title) },
        ...(end ? [{ label: 'Navigate to the end', run: () => guide.navigateTo(`End of ${t.title}`, end[0], end[1]) }] : [])
      ]
    });
  }

  /**
   * A park, forest, garden or reserve tapped by its name or outline: its write-up, if it has one,
   * else its name and kind. Unlike a landmark it offers no Navigate here: a place has no one point
   * to go to, and its write-up says how to get in.
   */
  function showPlace(
    hit: Omit<PlaceHit, 'ha'>,
    at: [number, number],
    // The search and Explore bring the entry with them, which may be in before the region's list is.
    list: PlaceEntry[] = data.places.id === host.region.id ? data.places.list : []
  ): void {
    void open({ ...placeCard(hit, list, routeTitle), at });
  }

  /** A place picked in the search, as a tap on it would open it. */
  function showSearchPlace(req: { name: string; kind: string; ele?: number; lon: number; lat: number }): void {
    const pop = landmarkPopup(landmarkFor(data.landmarks.list, req), { name: req.name, kind: req.kind, ele: req.ele });
    void open(landmarkCard(pop, [req.lon, req.lat]));
  }

  /** A route hit from a trail line alone has no name: it takes the route's title. A hike's line takes its hike's, and its day. */
  function named(hit: TapHit): TapHit {
    if (hit.kind === 'own-hike') {
      const t = lineOf(hit);
      const its = t && lineName(t);
      return its ? { ...hit, name: its.title, fact: its.day } : hit;
    }
    if (hit.name || (hit.kind !== 'route' && hit.kind !== 'hike-all')) return hit;
    return { ...hit, name: routeTitle((hit.data as { routeId: string }).routeId) ?? '' };
  }

  const lineOf = (hit: TapHit) => get(savedTracks).find((x) => x.id === (hit.data as MapGeoJSONFeature).properties?.id);

  /** True while a row of the list is being opened: its card keeps the list behind it. */
  let picking = false;

  /** Opens what one hit is, as a tap on it alone would. By its kind, never its layer. */
  function openHit(hit: TapHit, at: [number, number]): void {
    // A list this hit is not from is an old one, which closing the card must not bring back.
    const list = get(whatsHere);
    if (list && !list.hits.includes(hit)) whatsHere.set(null);
    picking = !!list && list.hits.includes(hit);
    try {
      openKind(hit, at);
    } finally {
      picking = false;
    }
  }

  function openKind(hit: TapHit, at: [number, number]): void {
    const f = hit.data as MapGeoJSONFeature;
    switch (hit.kind) {
      case 'waypoint': {
        const w = get(waypoints).find((x) => x.id === (hit.data as { id: number }).id);
        if (w) showWaypoint(w);
        return;
      }
      case 'hike-mark':
        return openHikeMark(f.properties ?? {}, (f.geometry as GeoJSON.Point).coordinates as [number, number]);
      case 'explore-place':
      case 'landmark':
      case 'gate':
      case 'water':
        return showLandmark(f);
      case 'trailhead': {
        const t = data.trailheads.list.find((x) => x.id === f.properties?.id);
        // One from elsewhere, with no entry of ours, is a landmark like any other.
        if (t) showTrailhead(t);
        else showLandmark(f);
        return;
      }
      case 'route':
      case 'hike-all':
        // The preview is the answer, and takes the panel: the list would sit on top of it.
        whatsHere.set(null);
        return select((hit.data as { routeId: string }).routeId);
      case 'cluster':
        // What was in reach is elsewhere on the screen after this.
        whatsHere.set(null);
        return zoomTo((hit.data as { center: [number, number] }).center, 2);
      case 'hike-day':
        return openDayCard((hit.data as { day: number }).day, at);
      case 'trip-day':
        return tripDay(f, at);
      case 'photo': {
        // The photo is the answer, on another page: no list stays behind it.
        whatsHere.set(null);
        return openPhoto((hit.data as { id: string }).id);
      }
      case 'own-hike':
      case 'own-route': {
        const t = lineOf(hit);
        if (t) openTrackCard(t, at);
        return;
      }
      case 'path':
      case 'waterway':
      case 'cliff':
        return showInfo(featureInfo(f.sourceLayer ?? '', f.properties ?? {}), { lng: at[0], lat: at[1] });
      case 'place':
        return showPlace(hit.data as PlaceHit, at);
    }
  }

  /** Several things in reach: they are listed in the panel, in place of any card. */
  function showWhatsHere(hits: TapHit[], at: [number, number]): void {
    closeCard();
    whatsHere.set({ hits: hits.map(named), at, open: openHit });
  }

  /**
   * Acts on a tap's one decision (tap-gather's decideAt): any old list goes first; then the one thing
   * opens, several are listed, or nothing puts the card away. A route under the finger on a trail line
   * is its line's own handler's to answer (the leg's card, MapView's onTrailClick), so here the card
   * only goes, as it did before that handler opened the leg.
   */
  function answerTap(d: TapDecision, at: [number, number]): void {
    whatsHere.set(null);
    if (d.kind === 'choose') return showWhatsHere(d.hits, at);
    // The card goes first: a pin, a whole hike's line or a cluster only selects or zooms, and the
    // card of the last tap must not stay up over that.
    closeCard();
    if (d.kind === 'none' || trailAnswers(d)) return;
    openHit(d.hit, at);
  }

  return { answerTap, openHit, showWhatsHere, open, openLegCard, showLandmark, openTrackCard, showInfo, showWaypoint, openDayCard, openHikeMark, tripDay, showPlace, showSearchPlace };
}
