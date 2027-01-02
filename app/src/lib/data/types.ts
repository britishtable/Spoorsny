import type { RepairSent } from '../tracks/walked';
import type { Exposure } from '../conditions/words';
import type { SegmentRole } from './segments';
import type { RouteShape } from '../hike/shape';
import type { components } from '../api/schema';
import type { MultiDayHike, MultiDaySummary } from './multi-day';
import type { HikeSummary } from '../hike/summary';
import type { RouteSeo } from '../seo/seo';

export interface Coords { lat: number; lon: number; zoom: number; }

/**
 * How well a route's position is known. `crawl` is the coordinate the source
 * page carried; `curated` was looked up and cited by hand; `osm-match` was tied
 * to a named OSM feature inside the route's own area; `area-approx` is the
 * area's centroid and is only as good as `coordsAccuracyM` says.
 */
export type CoordsSource = 'crawl' | 'curated' | 'osm-match' | 'area-approx' | 'line';

/** Where a route comes from: the Mountain Meanders guide, a named OpenStreetMap route, or a line Spoorsny built by hand. */
export type RouteSource = 'mountain-meanders' | 'openstreetmap' | 'kaapspoor';

export interface OsmRef { type: string; id: number; name: string; }

/**
 * One entry of data/route-locations.json, written by tools/geocode.
 *
 * Split by `source` so the optional fields are discriminated rather than
 * merely conventional: only an `area-approx` entry can carry an accuracy
 * radius, and only an `osm-match` entry an OSM reference.
 */

/** A location the app can place on the map as a point. */
export interface PreciseLocation {
  coords: Coords;
  source: 'crawl' | 'curated' | 'osm-match';
  osm?: OsmRef;
}

/** An area-level guess. Deliberately NOT rendered as a point: it carries a
 *  radius in kilometres, and drawing it as a dot would imply metre precision
 *  the coordinate does not have. Held here until the map can draw uncertainty. */
export interface ApproximateLocation {
  coords: Coords;
  source: 'area-approx';
  accuracyM: number;
}

export type RouteLocation = PreciseLocation | ApproximateLocation;

/** What every route entry carries, on the index and in its content alike. */
export interface RouteEntry {
  /** The route's identity: the key its hikes, notes, reviews and reports are stored under. Never changes. */
  id: string;
  /**
   * The last part of the route page's address, where that is not the id: a name a person can read
   * ("elephants-eye-trail") for a route whose id is an OpenStreetMap number (src/lib/seo/seo.ts).
   * The id's own address still answers, and forwards here. Read it through `routeSlug`.
   */
  slug?: string;
  /**
   * The address (as `slug`) of the longest part of the same trail, where OpenStreetMap holds one trail
   * in parts and this is another of them (scripts/same-trail.ts): the page names that one to search
   * engines as the one to list, and the sitemap lists only that one. Absent on that one, and on every other route.
   */
  sameTrailAs?: string;
  title: string;
  area: string[];
  coords: Coords | null;
  /** Never null when `coords` is non-null, and vice versa. */
  coordsSource: CoordsSource | null;
  /** Metres. Set for `area-approx` only. */
  coordsAccuracyM: number | null;
  /** Set for `osm-match` only. */
  coordsOsm: OsmRef | null;
  /**
   * OSM names of paths this route's description mentions, in the order the
   * prose introduces them. Empty when it names none — 24 of the 133 in-region
   * routes do. These are paths the description REFERS TO, which includes
   * escape routes and paths merely crossed; they are not the route's own line.
   * See docs/superpowers/specs/2026-08-06-phase4e-named-paths-design.md.
   */
  mentionedPaths: string[];
  /**
   * True when the author has drawn this route's MAIN line. Approach and exit
   * segments without a main are not a route. The geometry itself lives in one
   * static file the map fetches once — see
   * docs/superpowers/specs/2026-08-17-drawn-route-lines-design.md.
   */
  hasLine: boolean;
  /**
   * From data/route-shapes.json, where a write-up says it; otherwise read from the line (inferShape).
   * 'out-and-back' here makes every figure the whole walk's, there and back (`wholeWalk`).
   */
  shape?: RouteShape;
  /** Other names this route is known by (the OpenStreetMap name of a merged guide route). Absent when none. */
  aliases?: string[];
  grade: string | null;
  gradeSource: 'label' | 'prose' | null;
  /** True when `grade` yields a level (`summariseGrade`), so difficulty reviews are relative to it. */
  graded: boolean;
  time: string | null;
  heightGain: string | null;
  isFullEntry: boolean;
  source: RouteSource;
  /** OSM's sac_scale in its own words, for a route OpenStreetMap grades. */
  difficulty: string | null;
  /** The winds the route is open to (data/route-exposure.json). Absent when nothing clear says so. */
  exposure?: Exposure;
}

export interface RouteIndexEntry extends RouteEntry {
  /** Set exactly when the route is a multi-day hike: what its list row says (data/multi-day-<region>.json). */
  multiDay?: MultiDaySummary;
  /**
   * The walk's length in metres, the figure the route's page gives: the drawn line's (`lineStats`),
   * or twice that for a walk there and back (`shape`).
   * Absent with no line, and for a multi-day hike, whose days say it. The published length instead,
   * where the page gives one (`publishedLength`).
   */
  distanceM?: number;
  /** Set with `distanceM` when it is the drawn line's and that is not the whole of the walk, or not all that is drawn. */
  pieces?: LinePieces;
  /**
   * For one of the app's own routes (source `kaapspoor`), what its line rests on, as `trail.basis` on
   * its page: 'osm' when the whole line is on mapped paths, 'approximate' or 'mixed' when any of it
   * is a guess, 'track' when it is a walked line with no mapped path under it. Absent otherwise.
   */
  basis?: string;
}

/**
 * One drawn segment of a route, without its geometry.
 *
 * The coordinates stay in the single static route-lines.geojson the map and
 * the route page each fetch once; carrying them here would put a few hundred
 * positions into every per-route JSON.
 */
export interface RouteSegmentMeta {
  segmentId: string;
  role: SegmentRole;
  /** The picker label. Null when the role holds only one option. */
  name: string | null;
  note: string | null;
}

/**
 * What the drawn line measures. `ascentM` is null when the line carries no
 * heights — "not measured" and "flat" are different claims.
 */
export interface RouteLineStats {
  distanceM: number;
  ascentM: number | null;
  /** For the time estimate; absent from files built before it was kept. */
  descentM?: number | null;
  /** Set when the line is not simply one walk from end to end. */
  pieces?: LinePieces;
  /** The length of the other paths mapped under the route's name, in no figure above. Absent when they are few. */
  sideM?: number;
}

/** A whole walk's length from a published source, for a line that cannot give it (data/route-lengths.json). */
export interface PublishedLength {
  distanceM: number;
  /** Who gives it, as the card says it: 'CapeNature'. */
  by: string;
  url: string;
}

/**
 * How a line drawn in several pieces lies. `joined`: the figures are the longest way through it, and
 * the rest is side paths (`sideM`); which of them a walk takes in is not known. `apart`: there are
 * gaps, so the figures are the legs' sum, said as "mapped", and the walk is longer by an unknown
 * amount. No walking time is worked out from either.
 */
export type LinePieces = 'joined' | 'apart';

/** A route's own file. Not an index entry spread over: its `multiDay` is the whole hike, not the summary. */
export interface RouteContent extends RouteEntry {
  sections: Record<string, string>;
  description: string;
  related: { id: string; slug?: string; title: string }[];
  /** Different outings that walk much of the same ground (data/route-shares-path.json). */
  sharesPath?: { id: string; slug?: string; title: string }[];
  /** Where the walk starts, to follow "Starts": 'at Upper Tokai parking'. Absent where our data names no place (scripts/starts.ts). */
  start?: string;
  /** The ids of the trailheads this route starts from (data/trailheads-<region>.json). */
  trailheads?: string[];
  attachments: string[];
  photoCount: number;
  sourceUrl: string;
  /**
   * The title of the guide page this route's text was cut from and edited, when one page described
   * two routes (data/route-splits.json): the credit says it is adapted, as CC BY-SA asks.
   */
  adaptedFrom?: string;
  /** Empty when nothing is drawn. Every segment, in file order. */
  segments: RouteSegmentMeta[];
  /**
   * The DEFAULT PLAN's numbers — first main, plus the first approach and exit
   * that connect to it. Null when the route has no main. Was "the longest
   * variant"; a reader walks a day, not a line.
   */
  lineStats: RouteLineStats | null;
  publishedLength?: PublishedLength;
  /**
   * Whether any source the app shows gives a walking time: the guide's time, a Time section, a
   * time in the write-up, or the trail note (scripts/published-time.ts). Only `false` lets the
   * page show an estimate; unknown counts as published.
   */
  publishedTime?: boolean;
  /** A summary worked out from the map's own data (scripts/route-summaries.ts), and what it rests on. */
  mapSummary?: { text: string; basis: string };
  /** What a network route adds: set on every OSM or hand-built route, and on a guide route that is also an OSM route. */
  trail?: TrailExtra;
  /** The whole hike, days and all, when the route is a multi-day hike. */
  multiDay?: MultiDayHike;
  /**
   * Two or three sentences of Spoorsny's own about the route: where it starts, the ground, what it is
   * known for. From data/route-summaries.json; absent until someone writes one. Never the guide's text.
   */
  summary?: string;
  /** The page's title and description for search engines, and its area page (src/lib/seo/seo.ts). */
  seo?: RouteSeo;
}

/** A network route's own facts, beyond the guide's. */
export interface TrailExtra {
  osmRelation: number | null;
  /** A named OSM path made a route: the lowest-numbered of its ways. */
  osmWay?: number | null;
  difficulty: string | null;
  /** The line's basis: 'osm' (mapped paths), 'approximate', or 'mixed'. */
  basis: string;
  descentM: number | null;
  /** A hand-built route's legs, in walking order. Empty for an OSM route. */
  legs: { from: string | null; to: string | null; note: string | null; approximate: boolean }[];
  /** The hand-built route's own source line. */
  sourceText: string | null;
  notes: { text: string; sources: { title: string; url: string }[] }[];
  links: { title: string; host: string; url: string }[];
  /** True on a guide route with no drawn line of its own, which shows the OSM route's line instead. */
  lineFromOsm: boolean;
  /** What the drawn line leaves out of the route, in a sentence (data/route-line-gaps.json). */
  notDrawn?: string;
}

/**
 * The walk actually taken, by segment id.
 *
 * Optional, and absent on every entry written before segments existed — which
 * is why `done` stays keyed on routeId rather than on a plan. A tick with no
 * plan is a legacy or unrecorded one, and stays valid forever.
 */
export interface JournalPlan {
  approach?: string;
  main?: string;
  exit?: string;
  reversed: boolean;
}

export interface JournalEntry {
  routeId: string;
  done: boolean;
  date: string | null;
  notes: string;
  plan?: JournalPlan;
}

/** A hike's structured review. Absent answers are omitted, never null. */
export type Review = components['schemas']['Review'];

export const DIFFICULTY_GRADED = ['EASIER', 'AS_GRADED', 'HARDER'] as const;
export const DIFFICULTY_UNGRADED = ['EASY', 'MODERATE', 'HARD'] as const;
export const SAFETY_ANSWERS = ['YES', 'MOSTLY', 'NO'] as const;
export const NAVIGATION_ANSWERS = ['OBVIOUS', 'TRICKY_JUNCTIONS', 'GOT_LOST'] as const;
export const WATER_ANSWERS = ['NONE', 'SEASONAL', 'RELIABLE'] as const;
export const REVIEW_NOTE_MAX = 2000;
export const REVIEW_SAFETY_NOTE_MAX = 1000;

export type Visibility = 'PRIVATE' | 'FRIENDS' | 'PUBLIC';

/** Where on its recording a hike starts and ends, in ms. Null: at the recording's own end. */
export interface PartEnds { from: number | null; to: number | null }
/** `movedAt`: when the hiker set them (ms), which alone decides between two sets. */
export interface LinePart extends PartEnds { movedAt: number }
/** Marks left on a hike that lost its line; `fileId`: that line's, as far as this phone knows. */
export interface LeftPart extends LinePart { fileId: string }

/** The line of a hike: what is known of it without its points, which are kept apart under `fileId`. */
export interface HikeLine {
  /** The id its file has on the account and its points have here. For a line from before hikes had their own, the old track's. */
  fileId: string;
  source: 'recorded' | 'imported';
  /** Null when its points have no times. ms. */
  startedAt: number | null;
  endedAt: number | null;
  /** [west, south, east, north] */
  bbox: [number, number, number, number];
  /** Set when the heights were read from the map's terrain. */
  heightsFrom?: 'map';
  /** Which edition of the map's terrain they were read from (map/terrain-editions.ts); of the heights on this device. */
  terrain?: number;
  /** Whether the account holds the file with its points. */
  uploaded: boolean;
  /** Its file is there, and no answer has yet shown this hike with the line: an answer without one does not mean it was removed. This phone's own. */
  untaken?: true;
  /** Why the account refused the file, in its words, or why this phone holds the line back (NOTHING_IN_BOTH); shown as lineNotSent has it (hike/line-not-sent.ts). Not the hike's own `syncError`: that may well be on the account, without its line. This phone's own. */
  refused?: string;
  /**
   * What its file waits for, after the account would not take it yet: the hiker's email address to be verified, or for
   * fewer uploads. `shared`: the line itself waits, for the hiker to share the hike again here, as it was shared elsewhere
   * with more people before the account had its line (sharedSince in sync/sync.ts). This phone's own.
   */
  held?: 'unverified' | 'too-many' | 'shared';
  /** Came from the account without its points; they download on the next sync. */
  needsFile?: boolean;
  /** No upload before this time (ms), after a failed one. */
  nextTryAt?: number;
  /** Failed uploads in a row, for the backoff. */
  attempts?: number;
  /** The part of its recording that is the hike. Absent: all of it, and never said otherwise. startedAt, endedAt and bbox are the part's. */
  part?: LinePart;
  /** The marks were moved, and the account has not said that it has them. This phone's own. */
  partWaiting?: true;
  /**
   * With `partWaiting`: the end that the hiker did not move here, in the marks of that very `movedAt`. It may have been
   * moved on another phone since this one last heard, and is then as the account has it before the marks are sent
   * (sync/sync.ts). Absent, or of another `movedAt`: both ends are this phone's word, as they are for any marks that the
   * hiker's own hand did not set (a join, a file read in, what a run narrows). This phone's own.
   */
  partKept?: { side: 'from' | 'to'; movedAt: number };
}

/** One walk, its line with it: the journal's unit. Many per route. A hike as it was before it had its line is library/move.ts's OldHike. */
export interface Hike {
  id: string; // crypto.randomUUID()
  routeId: string | null; // null: a hike off the written routes (it then has a title or a line)
  title: string; // '' when the route names it
  description: string;
  hideEnds: boolean; // hide the line's start and end from others
  /** The hiker turned hiding the ends off, and the server has not heard: it shows hidden ends for nothing less. This phone's own. */
  showEndsChosen?: true;
  /** The hiker turned hiding the ends on, and the server has not said that they are hidden: a newer copy that shows them is hidden again (sync/sync.ts). This phone's own. */
  hideEndsChosen?: true;
  date: string | null; // YYYY-MM-DD; null = date not recorded
  notes: string;
  visibility: Visibility;
  /**
   * The hiker chose `visibility` knowing that a hike logged by hand is shown as they choose. Without it such a hike is
   * theirs alone, whatever `visibility` says: those from before 26 December 2026 were said to be. See `visibilityOf`.
   */
  shareConfirmed?: boolean;
  /** The picture of the hike's map comes before its photos where others see it. Absent: never chosen here, nor said by the server. */
  routeFirst?: boolean;
  /** Left by a build whose server said nothing of `routeFirst`: sent once more, and then forgotten (sync/sync.ts). This phone's own. */
  routeFirstWaiting?: true;
  /** The last putting right of its figures that was sent, for which copy. While the account still has that copy, it refused it: not sent again. This phone's own. */
  repairSent?: RepairSent;
  notesVisibility: Visibility; // always PRIVATE: notes are never shared; kept for old exports
  plan?: JournalPlan;
  review?: Review;
  summary?: HikeSummary; // what a finished hike came to, built once at Finish
  /** Its line, without the points, which are kept apart (library/points.ts). Null for a hike with none. */
  line: HikeLine | null;
  /** The hiker deleted the line, and the server has not heard. This phone's own. */
  lineRemoved?: true;
  /** With `lineRemoved`: the file of that line. Another that the hike has on the account by then stays. This phone's own. */
  removedFile?: string;
  /**
   * With no line: the marks the account keeps for it. Its start, finish and figures are of that part of its recording, and
   * another hike that has that recording here is no wider (sync/sync.ts). It goes when the hike is given a line. This phone's own.
   */
  leftPart?: LeftPart;
  /**
   * With no line, deleted ones too: this phone has had one for it, so the hiker who deletes or shares it here knew of one.
   * Without it a write says that this phone knows of none (`knowsNoLine`), and the account then neither deletes a hike that
   * has one after all, nor shares it with more people. This phone's own.
   */
  lineKnown?: true;
  /** What the hiker asked for and the account did not do, as the hike had a line that this phone had not heard of; or `line`: its line is held back (HikeLine.held) (notTakenWords in journal/store.ts). This phone's own. */
  notTaken?: 'deletion' | 'sharing' | 'line';
  /** Made for a recording that this hike has now, and waiting to be deleted (library/join.ts): shown nowhere. This phone's own. */
  joinedTo?: string;
  /**
   * Deleted here by the join of its recording to the hiker's own hike, not by the hiker (library/join.ts), with what it
   * had then, which that hike has had its share of. Before this deletion is sent the account is asked what the hike has
   * by now, and anything more is carried over first (sync/sync.ts); what was, and the account has answered for on that
   * hike, is then said here too, so that it is carried once. This phone's own.
   */
  goneByJoin?: { title: string; notes: string; description?: string; review?: Review };
  /**
   * What was written here in a hike made for a recording, deleted on another phone before it was sent: it goes to the hike
   * that has the recording, or to one of its own, whose id is `own` once that is made (library/join.ts). `named`: the account
   * had all that was written, which went with the hike; this is only what to call one for a photo still to be sent, if there is any. This phone's own.
   */
  left?: {
    title: string; notes: string; description: string; review?: Review;
    routeId: string | null; date: string | null; startedAt: string | null; finishedAt: string | null; own?: string; named?: true;
  };
  /** Deleted here before the account heard, when the points of this file, its line's, were only there: they are fetched before the deletion is sent, which takes the file. This phone's own. */
  fetchFirst?: string;
  /** The hike's one set of figures: its line's, or for a hike with none what was known when it was finished. Null where not known. */
  distanceM: number | null;
  ascentM: number | null;
  movingS: number | null;
  /** What the figures were measured on and how (figuresMark in tracks/walked.ts); only a greater one replaces them. Absent: not known, the least. */
  measuredOn?: number;
  /** Whether its line is drawn on the map. This phone's own, never sent. */
  visible: boolean;
  startedAt: string | null; // ISO instant
  finishedAt: string | null;
  /** Not sent before this time (ms), after the account failed to answer for it, and how often in a row it has. This phone's own. */
  nextTryAt?: number;
  attempts?: number;
  updatedAt: string; // ISO instant, LWW key
  deleted: boolean;
  // local sync state, never sent or exported
  owner: string | null; // user id this hike is synced to; null = never synced
  pending: boolean; // has local changes the server has not accepted
  syncError?: string; // server 400/409 detail; cleared by the next edit
  /** The account keeps a picture of this hike's map as friends get it now. Absent: the server has not said (hike/map-picture.ts). */
  mapPictureCurrent?: boolean;
}

/** A line to follow, that is no hike's. Its points are kept apart, under its id. */
export interface OwnRoute {
  id: string;
  name: string;
  source: 'imported' | 'recorded';
  addedAt: number;
  /** Its place in the file it came from, among others of the same `addedAt`. */
  seq?: number;
  distanceM: number;
  ascentM: number | null;
  /** [west, south, east, north] */
  bbox: [number, number, number, number];
  /** These as a hike's line has them (HikeLine), and the mark of its figures (Hike). */
  heightsFrom?: 'map';
  terrain?: number;
  measuredOn?: number;
  /** The last putting right of its figures that was sent, for which copy; kept on this device. */
  repairSent?: RepairSent;
  visible: boolean;
  updatedAt: string; // ISO instant, LWW key
  deleted: boolean;
  owner: string | null;
  pending: boolean;
  uploaded: boolean;
  needsFile?: boolean;
  /** Why the account refused it, in its words, and what its file waits for (HikeLine); shown as routeProblem has them. */
  syncError?: string;
  held?: HikeLine['held'];
  nextTryAt?: number;
  attempts?: number;
}

/** Per-route planning notes, separate from any hike. */
export interface RouteNotes {
  routeId: string;
  notes: string;
  plan?: JournalPlan;
  updatedAt: string;
  /** The account the notes belong to once synced or written signed in; null or absent: this phone's. */
  owner?: string | null;
  /** Written here and not yet on the account. */
  pending?: boolean;
  /** The server's reason for refusing them; kept, and not sent again until edited. */
  syncError?: string;
}
