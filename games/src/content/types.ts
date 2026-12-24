import type { Pt } from '../engine/golf';

/** What a hole asks. classic: fastest line. energy: fastest line you can afford. beacons: two places on the way. */
export type HoleType = 'classic' | 'energy' | 'beacons';

export interface Hole {
  id: string;
  region: string;
  type: HoleType;
  /** The place the flag stands on. */
  title: string;
  /** What kind of place that is: peak, hut, cave. */
  kind: string;
  /** One line about the hole: where from, and how much up or down. */
  about: string;
  /** The named place the hole starts from, if it has one. */
  start: string | null;
  /** Start and flag, in cells of the hole's own grid. */
  a: Pt;
  b: Pt;
  /** Pins the player may place. */
  pins: number;
  /** Energy the player has, on an energy hole. */
  budget?: number;
  beacons?: { at: Pt; name: string }[];
  /** The course setter's line. */
  ref: { pins: Pt[]; min: number; effort: number; m: number; up: number };
  /** Par, in minutes. */
  par: number;
  /** The hole's ground: public/holes/<id>.png, and where its corner sits in zoom-12 map pixels. */
  grid: { w: number; h: number; cell: number; ox: number; oy: number };
  difficulty: 1 | 2 | 3;
}

export interface Course {
  id: string;
  title: string;
  region: string;
  holes: string[];
  tutorial?: boolean;
}

export interface Content {
  made: string;
  regions: { id: string; label: string }[];
  holes: Hole[];
  courses: Course[];
  /** The holes the daily hole is drawn from, in turn. */
  daily: string[];
}
