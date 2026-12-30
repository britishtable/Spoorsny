/** What a route is called and measures, as Spoorsny says it, and where its page is. */
export interface RouteInfo {
  id: string;
  title: string;
  /** The id in the route's address, spoorsny.app/route/<page>. A day of a longer hike opens the hike. */
  page: string;
  /** Metres, metres of climbing and metres of descent for the whole walk, the app's own figures. */
  m: number;
  up: number;
  down: number;
  /** The app counts this route there and back; its line and profile here are the way out. */
  back?: true;
  /** The Mountain Meanders page the route comes from. */
  mm?: string;
}
/** A region's lines, in a file of its own (public/lines/<region>.json): `RouteInfo` and the packed line. */
export type RegionLines = Record<string, RouteInfo & { line: number[] }>;

export interface Question {
  id: string;
  region: string;
  /** Four route ids: the lines A, B, C and D. */
  routes: string[];
  /** Which of them the profile belongs to. */
  answer: number;
  /** One (easy) to five (hard). */
  level: number;
}
export interface Content {
  regions: { id: string; label: string }[];
  questions: Question[];
  /** Five question ids a day, easy first. */
  daily: string[][];
  /** Question ids by region, easy first. */
  practice: Record<string, string[]>;
}
