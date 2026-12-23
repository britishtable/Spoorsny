/**
 * Where to start: parking, gate, hours, fee and parking safety, from data/trailheads-<region>.json,
 * written only from the pages in each entry's sources, read on its `checked` date. A fact nobody
 * published is left out. An entry whose place card already holds gates and fees (`placeId`) takes
 * them from the place, so they are kept in one spot.
 */
import { hoursToday, textSection } from '../map/card-shape';
import type { Card, CardSection, Chip } from '../map/info-card';
import type { PlaceEntry } from '../map/places';

export interface TrailheadEntry {
  id: string;
  name: string;
  lon: number;
  lat: number;
  parking?: string;
  gate?: string;
  hours?: { months: [number, number]; open: string; close: string }[];
  fee?: string;
  /** Warnings from SAPS or the area's safety body, each dated (YYYY-MM-DD, '' when undated) and attributed. */
  safety?: { text: string; date: string; by: string }[];
  /** A place card that already holds gates and fees: its `id` or `osmId`. */
  placeId?: string;
  /** The name of the map's own landmark at this spot, when it differs, so a tap opens this card. */
  landmark?: string;
  howToGetThere?: string;
  routes: string[];
  sources: { title: string; url: string }[];
  checked: string;
}

export interface TrailheadsFile {
  region: string;
  trailheads: TrailheadEntry[];
}

/** The place an entry refers to; null with none. */
export const trailheadPlace = (t: TrailheadEntry, places: PlaceEntry[]): PlaceEntry | null =>
  (t.placeId && places.find((p) => p.id === t.placeId || p.osmId === t.placeId)) || null;

/** The points the map draws; a tap reads the entry back by its id. */
export function trailheadFeatures(list: TrailheadEntry[]): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: list.map((t) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [t.lon, t.lat] },
      properties: { id: t.id, name: t.name, ...(t.landmark && { landmark: t.landmark }) }
    }))
  };
}

/** Driving directions to a spot, which a phone opens in its maps app. */
export const drivingUrl = (lat: number, lon: number): string =>
  `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}&travelmode=driving`;

/** Opens another site as the pages' own links do, so the app's WebView takes the same path. */
export function openExternal(url: string): void {
  const a = Object.assign(document.createElement('a'), { href: url, target: '_blank', rel: 'noopener' });
  document.body.append(a);
  a.click();
  a.remove();
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A warning older than this may no longer hold. */
const CURRENT_DAYS = 180;

/** Newest first: the current one is seen while the section is shut, the others inside it. */
function safetySection(safety: TrailheadEntry['safety'], now: Date): CardSection | null {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const warnings = [...(safety ?? [])]
    .sort((a, b) => b.date.localeCompare(a.date))
    .map(({ text, date, by }) => {
      const current = date !== '' && (today - Date.parse(date)) / 86_400_000 <= CURRENT_DAYS;
      const [y, m, d] = date.split('-').map(Number);
      const day = date ? `${d} ${MONTHS[m - 1]} ${y}` : 'undated';
      return { current, text: `${text} (${by}, ${day}${current ? '' : '; may have changed'})` };
    });
  if (!warnings.length) return null;
  const first = warnings[0].current ? warnings[0].text : undefined;
  return {
    heading: 'Parking safety',
    body: { type: 'list', items: warnings.slice(first ? 1 : 0).map((w) => w.text) },
    ...(first && { firstLine: first })
  };
}

/** A trailhead's card. The caller adds its actions: how to get there differs on the map and off it. */
export function trailheadCard(t: TrailheadEntry, place: PlaceEntry | null, now: Date): Card {
  const facts: [string, string | null | undefined][] = [
    ['Parking', t.parking],
    ['Gate', t.gate],
    ['Hours', hoursToday(place?.hours ?? t.hours, now)],
    ['Fee', place?.fee?.chip ?? t.fee]
  ];
  const chips: Chip[] = facts.flatMap(([label, value]) => (value ? [{ label, value }] : []));
  const sections = [textSection('How to get there', t.howToGetThere), safetySection(t.safety, now)].filter((s) => s !== null);
  const seePlace = place && (place.fee || place.hours || place.gates?.length);
  return {
    title: t.name,
    sub: 'Trailhead',
    summary: seePlace ? `Gates and fees: see ${place.name}.` : undefined,
    chips: chips.length ? chips : undefined,
    sections: sections.length ? sections : undefined,
    sources: t.sources.map((s) => ({ ...s, host: new URL(s.url).hostname.replace(/^www\./, '') })),
    checked: t.checked,
    at: [t.lon, t.lat]
  };
}
