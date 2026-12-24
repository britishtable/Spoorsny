import { sentencesOf, splitSummary, textSection } from './card-shape';
import type { CardSection, Chip } from './info-card';

/**
 * What a tapped landmark is, from data/landmarks-<region>.json: text written only from the
 * pages listed in its sources. A landmark with nothing published about it has no entry, and
 * its popup says so rather than inventing a description.
 */
export interface Landmark {
  /**
   * Its permanent id, '<region>/<slug>' (scripts/landmark-ids.ts): what a hiker's tick is kept
   * against, so it never changes. A gate the build makes from a place has none.
   */
  id?: string;
  name: string;
  kind: string;
  lon: number;
  lat: number;
  text: string;
  sources: { title: string; url: string }[];
  /**
   * Where lon and lat come from, for a place the map tiles have no point for (the Maltese Cross):
   * the URL of one of `sources`, such as its OpenStreetMap element. Without it the position is the
   * tiles' own point for the place. Such a place shows only where the app draws from this file:
   * Explore's layer, the search, and the 'place' labels.
   */
  position?: string;
  /** The date its pages were read, when that is not the file's own 'checked' date. */
  checked?: string;
  /** A park gate's name in OSM, where it has one: the tiles' own gate of that name is left undrawn. */
  osmName?: string;
}

/** Matches a tapped feature to an entry within this distance. */
const NEAR_M = 400;
/**
 * A tapped feature with a name of its own takes an entry of another name only this close: the
 * same place spelt differently (entries sit on OSM's point, within a metre), never a neighbour.
 * The Back Table's huts are 70 to 150 m apart.
 */
const RENAMED_M = 50;

function metres(a: { lon: number; lat: number }, b: { lon: number; lat: number }): number {
  const k = Math.PI / 180;
  const x = (b.lon - a.lon) * k * Math.cos(((a.lat + b.lat) / 2) * k);
  const y = (b.lat - a.lat) * k;
  return Math.hypot(x, y) * 6371008.8;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

const NEK = new Set(['pass', 'saddle']);

/**
 * Whether an entry of kind `entry` describes a tapped feature of kind `tapped`. OSM maps the
 * same nek as a pass or a saddle, and the peaks layer (tapped as 'peak') carries saddles too.
 */
const sameKind = (entry: string, tapped: string) =>
  entry === tapped || (NEK.has(entry) && (NEK.has(tapped) || tapped === 'peak'));

/**
 * The entry for a tapped feature: the same name within reach if there is one, else the
 * nearest entry within reach. OSM's names and the display names differ ("Waaihoekpiek" is
 * "Waaihoek Peak"), so position decides and the name only breaks ties; a named feature takes an
 * entry of another name only within RENAMED_M, so a neighbour's text never lands on it. When the tapped
 * feature's kind is known, only entries of that kind count: a toilet beside a hut is not the hut.
 */
export function landmarkFor(
  list: Landmark[],
  f: { name?: string | null; lon: number; lat: number; kind?: string | null }
): Landmark | null {
  const near = list
    .filter((l) => !f.kind || sameKind(l.kind, f.kind))
    .map((l) => ({ l, d: metres(l, f) }))
    .filter((x) => x.d <= NEAR_M)
    .sort((a, b) => a.d - b.d);
  if (!near.length) return null;
  if (!f.name) return near[0].l;
  const named = near.find((x) => norm(x.l.name) === norm(f.name!));
  if (named) return named.l;
  return near[0].d <= RENAMED_M ? near[0].l : null;
}

const KIND: Record<string, string> = {
  peak: 'Peak', hut: 'Hut', pass: 'Pass', saddle: 'Saddle', cave: 'Cave', river: 'River',
  place: 'Place', cliff: 'Cliff', viewpoint: 'Viewpoint', water: 'Water', camp: 'Campsite', range: 'Mountain range',
  waterfall: 'Waterfall', gate: 'Gate', 'park-gate': 'Gate', trailhead: 'Trailhead', toilets: 'Toilets', beacon: 'Trig beacon',
  history: 'Historic site', picnic: 'Picnic spot', food: 'Café or restaurant', info: 'Information board', shelter: 'Shelter',
  kloof: 'Kloof', ridge: 'Ridge', stream: 'Stream', rock: 'Rock formation'
};

/** What a kind of place is called: "Hut", "Trig beacon"; "Landmark" for a kind with no name of its own. */
export const kindLabel = (kind: string): string => KIND[kind] ?? 'Landmark';

/** What a historic site is, from OSM's historic=* value. */
const HISTORIC: Record<string, string> = {
  ruins: 'Ruin', fort: 'Fort', cannon: 'Cannon', memorial: 'Memorial', monument: 'Monument', wreck: 'Wreck',
  archaeological_site: 'Archaeological site', castle: 'Castle', tomb: 'Tomb', bunker: 'Bunker',
  battlefield: 'Battlefield', heritage: 'Heritage site', building: 'Historic building', manor: 'Manor house',
  house: 'Historic house'
};

export interface LandmarkPopup {
  title: string;
  sub: string;
  summary: string | null;
  chips: Chip[];
  /** The rest of the write-up, folded. */
  sections: CardSection[];
  sources: { title: string; host: string; url: string }[];
  /** The entry's permanent id when it can be ticked: null for a trailhead, and for a feature with no entry of ours (a gate the build made, a map name). */
  landmarkId: string | null;
}

/**
 * A sentence that warns of something now: a closure, no access, crime, an unsafe way. An old
 * closing told as history ('It closed in 1975') is not one.
 */
const WARNS = /\b(is|are|was|been) (now )?(fenced off and )?(closed|locked)\b|\b(listed|marks) [^.]*\bclosed\b|\bno (access|safe)\b|\bnot safe\b|prohibit|(not|no) allow|\b(don't|do not)\b|\bcrime\b|\bmugg|\battacked\b|\brescues\b|slippery|hazardous|\bcheck [^.]*(notice|access)/i;

/**
 * The write-up past its summary, folded; its first warning is said under the heading, seen
 * unopened, and the fold holds them all.
 */
function moreSection(rest: string[]): CardSection[] {
  const more = textSection('More', rest.join('\n'));
  if (!more) return [];
  const warning = rest.flatMap(sentencesOf).find((s) => WARNS.test(s));
  return [{ ...more, ...(warning && { firstLine: warning }) }];
}

/** The popup for a tapped feature, with or without a description. */
export function landmarkPopup(
  l: Landmark | null,
  f: { name?: string | null; ele?: string | number | null; kind?: string | null; subtype?: string | null }
): LandmarkPopup {
  const ele = Number(f.ele);
  const kind = (f.kind === 'history' && HISTORIC[f.subtype ?? '']) || KIND[l?.kind ?? f.kind ?? ''] || 'Landmark';
  const height = Number.isFinite(ele) && ele > 0 ? `${Math.round(ele).toLocaleString('en-US')} m` : null;
  const { summary, rest } = splitSummary(l?.text ?? '');
  return {
    title: l?.name ?? f.name ?? kind,
    sub: kind,
    summary: summary || null,
    chips: height ? [{ label: 'Height', value: height }] : [],
    sections: moreSection(rest),
    sources: (l?.sources ?? []).map((s) => ({ ...s, host: new URL(s.url).hostname.replace(/^www\./, '') })),
    landmarkId: l?.id && l.kind !== 'trailhead' ? l.id : null
  };
}
