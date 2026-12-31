import { get } from 'svelte/store';
import { hikes } from '$lib/journal/store';
import { deletePoints, pointsHere } from '$lib/library/points';
import { ownRouteRecords } from '$lib/library/routes';
import { trackRecords, type SavedTrack } from '$lib/tracks/store';

type Known = Pick<SavedTrack, 'heightsFrom' | 'terrain' | 'visible'>;

/** Lines that hikes and routes here have lost to what the account sent, whose points are still here, with what is known of them. */
const loose = new Map<string, Known>();

/** Notes that a hike or a route here loses this line to what the account sent. Its points stay until dropLoosePoints. */
export function loosen(fileId: string, { heightsFrom, terrain, visible }: Known): void {
	if (get(pointsHere).has(fileId)) loose.set(fileId, { heightsFrom, terrain, visible });
}

/** What is known of a line whose points are here, whoever has it or had it. */
export const knownLine = (fileId: string): Known | undefined => get(trackRecords).find((t) => t.id === fileId) ?? loose.get(fileId);

/**
 * Deletes the points of lines the account took from hikes and routes here, unless a live hike or route has them. Only
 * once all it has to say is applied: a line may have moved to a hike that comes later, and its file may not be had again.
 */
export async function dropLoosePoints(): Promise<void> {
	for (const id of [...loose.keys()]) {
		const had = [...get(hikes).values()].some((h) => !h.deleted && h.line?.fileId === id) || get(ownRouteRecords).some((r) => !r.deleted && r.id === id);
		if (!had) await deletePoints(id);
		loose.delete(id);
	}
}
