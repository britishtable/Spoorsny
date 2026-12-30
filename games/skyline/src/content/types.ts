/** Lengths in a drawing are in units of 1/2000 of its width. It is 2000 wide and SHEET_H high. */
export const SHEET_W = 2000;
export const SHEET_H = 1760;

export interface Peak {
  name: string;
  /** Metres: the listed height where there is one, otherwise the ground's own. */
  ele: number;
  lon: number;
  lat: number;
  /** Kilometres from the viewpoint, and the compass bearing to it. */
  km: number;
  bearing: number;
  /** Where its summit is on the drawing. Absent when it cannot be seen in this view. */
  at?: [number, number];
}
export interface Ridge {
  /** How far off it is, in km. */
  km: number;
  /** How bold a step it is from this ridge to what is seen behind it: 0 a fold in a slope, 1 a skyline. */
  w: number;
  /** x, y, then the step to each next point. */
  p: number[];
}
export interface View {
  id: string;
  region: string;
  from: { name: string; kind: string; lon: number; lat: number; ele: number };
  /** The middle of the view, and how wide it is, in degrees. */
  bearing: number;
  fov: number;
  /** Heights are drawn this many times too tall. */
  tall: number;
  peaks: Peak[];
  /** The marked peak, and the four names offered, as places in `peaks`. */
  answer: number;
  choices: number[];
  /** For "which one is it?": the summits to pick from, left to right. Absent if too few stand apart. */
  find?: number[];
  ridges: Ridge[];
  /** Pen strokes down the shaded slopes: km, then x, y and steps as in a ridge. */
  strokes: number[][];
  /** Lines on the water: x, y, length. */
  water: [number, number, number][];
  /** A small square of ground for the map: heights in metres / `unit`, one byte each, in base64. Sea is 0. */
  map: { west: number; south: number; east: number; north: number; n: number; unit: number; z: string };
  /** Where the link after the answer goes on spoorsny.app: an area of the guide, if the peak is in one. */
  area?: { id: string; name: string };
}
export interface ViewEntry {
  id: string;
  region: string;
  level: 1 | 2 | 3;
  from: string;
  peak: string;
  find: boolean;
}
export interface Content {
  /** True when the land is made up. The game then says so on every page. */
  sample: boolean;
  regions: { id: string; label: string }[];
  views: ViewEntry[];
}
