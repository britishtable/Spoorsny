import type { Hike } from '$lib/data/types';
import type { SavedTrack } from '$lib/tracks/store';
import { hikeOf } from './fixtures';
import { asLine, moveOf, type OldHike } from './move';

/** A hike logged by hand, or with this line: under the line's id, with its figures. */
export function walkOf(partial: Partial<Hike> = {}, line: SavedTrack | null = null): Hike {
  const { trackId: _, summary: _s, ...rest } = hikeOf();
  return { ...rest, ...(line ? asLine(line) : { line: null, distanceM: null, ascentM: null, movingS: null, visible: false }), ...partial };
}

/**
 * Puts hikes and tracks written as they were before the move on this device, as the move makes them: beside what is
 * there, in memory and in the database. `gone`: ids of deleted hikes, whose recordings are then routes to follow.
 */
export async function seed(hikes: OldHike[], tracks: SavedTrack[] = [], gone: string[] = []): Promise<void> {
  const [{ applyServerHike }, { applyRoute }] = [await import('$lib/journal/store'), await import('./routes')];
  const moved = moveOf(hikes, tracks, new Set(gone), new Set(hikes.map((h) => h.id)));
  const points = new Map(moved.points.map((p) => [p.id, p]));
  for (const h of moved.hikes) await applyServerHike(h, { points: h.line ? points.get(h.line.fileId) : undefined });
  for (const r of moved.routes) await applyRoute(r.id, () => r, r.deleted ? undefined : points.get(r.id));
}

/** Leaves no hike, route or points on this device. */
export async function clearLibrary(): Promise<void> {
  const [{ get }, { replaceAll }, { applyRoute, loadRoutes, ownRouteRecords }] = [await import('svelte/store'), await import('$lib/journal/store'), await import('./routes')];
  await replaceAll({ hikes: [], routeNotes: [] });
  await loadRoutes();
  for (const r of get(ownRouteRecords)) await applyRoute(r.id, () => null);
}
