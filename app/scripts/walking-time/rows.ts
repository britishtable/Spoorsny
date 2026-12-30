/**
 * The published walking times a formula is scored against, each with the ground it covers: the
 * stretch of the route's drawn line, in the direction walked. tools/walking-time/truth.json says
 * where each time comes from and which were left out. Needs `npm run build:data` first.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assemble, planSegments, resolvePlan } from '../../src/lib/data/plan';
import type { RouteIndexEntry } from '../../src/lib/data/types';
import { reverseCoords, type Point3 } from '../../src/lib/map/profile';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const DATA = resolve(app, 'static/data');
export const TOOLS = resolve(app, '../tools/walking-time');
export const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

export type Leg = 'up' | 'down' | 'round' | 'once';

export interface TruthRow {
  route: string;
  leg: Leg;
  /** The stated range, in hours. */
  hours: [number, number];
  says: string;
  roles?: string[];
  along?: boolean;
  /** On a way down: the time is for this very way. */
  exact?: boolean;
  /** Routes that share their ground, kept on one side of the split. */
  group?: string;
  publishedKm?: number;
}

/** A time to be matched. `legs` are walked one after the other: two there and back, else one. */
export interface Row {
  id: string;
  group: string;
  leg: Leg;
  exact: boolean;
  hours: number;
  range: [number, number];
  route: Pick<RouteIndexEntry, 'grade' | 'difficulty'>;
  area: string;
  legs: Point3[][];
}

type Lines = Parameters<typeof planSegments>[0];

/** `more`: with the times found since the fitting (more-times.json), which it never saw. */
export function truthRows(more = false): Row[] {
  const from = [resolve(TOOLS, 'truth.json'), ...(more ? [resolve(app, 'scripts/walking-time/more-times.json')] : [])];
  const truth = from.flatMap((path) => readJson<{ rows: TruthRow[] }>(path).rows);
  const index = new Map(readJson<RouteIndexEntry[]>(resolve(DATA, 'routes-index.json')).map((e) => [e.id, e]));
  const lines = readJson<Lines>(resolve(DATA, 'route-lines.geojson'));
  return truth.map((t) => {
    const entry = index.get(t.route);
    if (!entry) throw new Error(`No route ${t.route}`);
    const chosen = resolvePlan(planSegments(lines, t.route, [])).chosen.filter((s) => !t.roles || t.roles.includes(s.role));
    const line = assemble(chosen);
    if (line.length < 2) throw new Error(`No line for ${t.route}`);
    const back = reverseCoords(line);
    return {
      id: t.route,
      group: t.group ?? t.route,
      leg: t.leg,
      exact: t.leg !== 'down' || t.exact === true,
      hours: (t.hours[0] + t.hours[1]) / 2,
      range: t.hours,
      route: { grade: entry.grade, difficulty: entry.difficulty },
      area: entry.area[0],
      legs: t.leg === 'round' ? [line, back] : t.leg === 'down' && !t.along ? [back] : [line]
    };
  });
}
