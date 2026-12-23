/**
 * What a tapped place is (a park, forest, garden or reserve), from data/places-<region>.json:
 * text written only from the pages in its sources, read on its `checked` date. A place with no
 * entry still says its name and kind. An entry joins its outline by OSM id (the tiles' `parks`
 * layer) or by our own outline's id (data/places.geojson), never both, and may also join other OSM
 * outlines by `alsoOsmIds`.
 */
import { placeChips, splitSummary, textSection } from './card-shape';
import type { Card, CardSection, SectionBody } from './info-card';

export type PlaceKind = 'national_park' | 'reserve' | 'garden' | 'park' | 'forest';

/**
 * A gate the place is entered by: an OpenStreetMap node (its point), named as the managing body
 * names it. The build draws each on the map as a landmark whose card is the note
 * (scripts/transform.ts, gateLandmarks).
 */
export interface PlaceGate {
  name: string;
  /** What the gate is for, from the place's own sources. */
  note: string;
  /** The titles of the place's sources the note is from; all of them when not given. */
  sources?: string[];
  /** Its name in OSM, where it has one: 'Gate 1'. */
  osmName?: string;
  /** The OSM node: 'n282876898'. */
  osm: string;
  lon: number;
  lat: number;
}

export interface PlaceEntry {
  /** One of our own outlines in data/places.geojson. */
  id?: string;
  /** The OSM element the tiles' outline came from: 'r2034100', 'w466197109'. */
  osmId?: string;
  /** Other OSM outlines that open this card: 'w1564542316', the 23 ha 'Tokai Forest' inside Lower Tokai. */
  alsoOsmIds?: string[];
  name: string;
  kind: PlaceKind;
  managedBy?: string;
  about: string;
  /** Short notes on the place itself, from `sources`, each folded under its own heading. */
  nature?: string | string[];
  history?: string | string[];
  geology?: string | string[];
  /** Prose, or a list; what a chip says is not said again here. */
  gettingIn?: string | string[];
  rules?: string | string[];
  facilities?: string | string[];
  safety?: string | string[];
  trails?: string[];
  gates?: PlaceGate[];
  /** The facts said as chips, each short and from `sources`. `chip`: 'R110 adults', 'Free'. */
  fee?: { chip: string; prices?: { who: string; price: string }[]; note?: string };
  /** Opening hours by month, 1 to 12, both ends included; [9, 3] wraps the year. */
  hours?: { months: [number, number]; open: string; close: string }[];
  dogs?: string;
  bikes?: string;
  permit?: string;
  /** Closures and warnings in the managing body's words, each with the date of the notice,
   * YYYY-MM-DD, or 'undated' when it gives none: never the day it was read. */
  alerts?: { text: string; date: string }[];
  /** Route ids that start in or pass through the place. */
  routes?: string[];
  sources: { title: string; url: string }[];
  /** The date its pages were read, YYYY-MM-DD. */
  checked: string;
  /**
   * Where the search and Explore fly to. Written into an OSM place's entry (its name's point and the
   * zoom the name first draws at, `lz`); for our own outlines the build takes both, and `bounds`,
   * from data/places.geojson (scripts/transform.ts, locatePlaces).
   */
  centre?: [number, number];
  lz?: number;
  /** west, south, east, north. */
  bounds?: [number, number, number, number];
}

export interface PlacesFile {
  region: string;
  places: PlaceEntry[];
}

/** A place under the finger: from the tiles (osmId) or from our own outlines (id). */
export interface PlaceHit {
  name: string;
  kind: PlaceKind;
  ha: number;
  osmId?: string;
  id?: string;
}

const KIND: Record<PlaceKind, string> = {
  garden: 'Botanical garden', forest: 'Forest', reserve: 'Nature reserve', national_park: 'National park', park: 'Park'
};

/** 'Botanical garden', 'Forest'. */
export const placeKindLabel = (kind: PlaceKind): string => KIND[kind] ?? 'Place';

/** How the map shows a whole place: its bounds where known, else its centre, close enough to see its name. */
export function placeCamera(
  e: Pick<PlaceEntry, 'centre' | 'lz' | 'bounds'>
): { bounds: [number, number, number, number] } | { center: [number, number]; zoom: number } | null {
  if (e.bounds) return { bounds: e.bounds };
  return e.centre && e.lz !== undefined ? { center: e.centre, zoom: e.lz + 1.5 } : null;
}

/** A rendered place feature's properties as a hit; null for one with no name or an unknown kind. */
export function placeHit(p: Record<string, unknown>): PlaceHit | null {
  const name = typeof p.name === 'string' ? p.name : '';
  const kind = String(p.kind ?? '') as PlaceKind;
  if (!name || !(kind in KIND)) return null;
  const ha = Number(p.ha);
  const hit: PlaceHit = { name, kind, ha: Number.isFinite(ha) ? ha : Infinity };
  if (typeof p.osm_id === 'string' && p.osm_id) hit.osmId = p.osm_id;
  else if (typeof p.id === 'string' && p.id) hit.id = p.id;
  return hit;
}

/** Where an entry's source is, said short: 'sanbi.org'. */
const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, '');

/** An alert older than this may no longer hold. */
const ALERT_DAYS = 180;

const linesOf = (text: string | string[] | undefined) => textSection('', text)?.body;

/** A section of several blocks under one heading; null with none. */
function section(heading: string, blocks: (SectionBody | undefined)[]): CardSection | null {
  const [body, ...more] = blocks.filter((b) => b !== undefined);
  return body ? { heading, body, ...(more.length && { more }) } : null;
}

/** [9, 3] as 'Sep–Mar'; [5, 5] as 'May'. */
const monthsText = ([from, to]: [number, number]) =>
  from === to ? MONTHS[from - 1] : `${MONTHS[from - 1]}–${MONTHS[to - 1]}`;

/** Gates as rows, the hours by season and ticket prices as tables, the prices' note, then the rest. */
function gettingInSection(e: PlaceEntry): CardSection | null {
  const prices = e.fee?.prices ?? [];
  const hours = e.hours ?? [];
  return section('Getting in', [
    linesOf(e.gates?.map((g) => g.name)),
    hours.length ? { type: 'table', rows: hours.map((h) => [monthsText(h.months), `${h.open}–${h.close}`]) } : undefined,
    prices.length ? { type: 'table', rows: prices.map((p) => [p.who, p.price]) } : undefined,
    linesOf(e.fee?.note),
    linesOf(e.gettingIn)
  ]);
}

/**
 * The alerts, newest first and undated ones last, then the safety words. A current alert is the
 * section's first line, seen under its heading while the section stays shut; an old or undated one
 * is inside and says it may have changed. An undated one says so, with the day we checked it, so
 * the check is never read as the notice's date.
 */
function safetySection(e: PlaceEntry, now: Date): CardSection | null {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const alerts = [...(e.alerts ?? [])]
    .sort((a, b) => Number(a.date === 'undated') - Number(b.date === 'undated') || b.date.localeCompare(a.date))
    .map((a) => {
      if (a.date === 'undated') return { current: false, text: `${a.text} (notice undated${e.checked ? `; checked ${dayText(e.checked)}` : ''}; may have changed)` };
      const current = (today - Date.parse(a.date)) / 86_400_000 <= ALERT_DAYS;
      return { current, text: `${a.text} (from ${dayText(a.date)}${current ? '' : '; may have changed'})` };
    });
  const first = alerts[0]?.current ? alerts[0].text : undefined;
  const others = alerts.slice(first ? 1 : 0).map((a) => a.text);
  const blocks = [linesOf(others), linesOf(e.safety)];
  if (!first) return section('Safety', blocks);
  return { ...(section('Safety', blocks) ?? { heading: 'Safety', body: { type: 'text', paragraphs: [] } }), firstLine: first };
}

/**
 * A place's card. `titleOf` names a route id; a route it cannot name (not in the list the map has)
 * is left off rather than shown as an id.
 */
export function placeCard(
  hit: { name: string; kind: PlaceKind; osmId?: string; id?: string },
  entries: PlaceEntry[],
  titleOf: (routeId: string) => string | undefined = () => undefined,
  now = new Date()
): Card {
  const e = entries.find((x) =>
    hit.osmId ? x.osmId === hit.osmId || (x.alsoOsmIds ?? []).includes(hit.osmId) : hit.id !== undefined && x.id === hit.id
  ) ?? null;
  const kind = placeKindLabel(e?.kind ?? hit.kind);
  if (!e) return { title: hit.name, sub: kind };
  const { summary, rest } = splitSummary(e.about);
  const chips = placeChips(e, now);
  const sections = [
    textSection('More', rest.join('\n')),
    textSection('Nature', e.nature),
    textSection('History', e.history),
    textSection('Geology', e.geology),
    gettingInSection(e),
    textSection('Rules', e.rules),
    textSection('Facilities', e.facilities),
    safetySection(e, now),
    textSection('Trails', e.trails)
  ].filter((s) => s !== null);
  const routes = (e.routes ?? []).flatMap((id) => {
    const title = titleOf(id);
    return title ? [{ id, title }] : [];
  });
  return {
    title: e.name,
    sub: e.managedBy ? `${kind} · ${e.managedBy}` : kind,
    summary,
    chips: chips.length ? chips : undefined,
    sections: sections.length ? sections : undefined,
    routes: routes.length ? routes : undefined,
    sources: e.sources.map((s) => ({ ...s, host: hostOf(s.url) })),
    checked: e.checked
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '2026-12-21' as '21 Dec 2026'; anything else as it is written. */
function dayText(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : iso;
}

/** '2026-12-21' as 'Checked 21 Dec 2026'. */
export function checkedText(iso: string): string {
  return `Checked ${dayText(iso)}`;
}
