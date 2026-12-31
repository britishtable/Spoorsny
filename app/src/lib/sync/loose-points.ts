import { get } from 'svelte/store';
import { dropUnusedPoints, pointsHere } from '$lib/library/points';
import { trackRecords, type SavedTrack } from '$lib/tracks/store';

type Known = Pick<SavedTrack, 'heightsFrom' | 'terrain' | 'visible'>;

/**
 * What is known of lines that hikes and routes here have lost to what the account sent, for the hike or route that has
 * them next. Not what says which points go: that is read from what is on the device, as a run may be cut short.
 */
const loose = new Map<string, Known>();

/** Notes that a hike or a route here loses this line to what the account sent. Its points stay until dropLoosePoints. */
export function loosen(fileId: string, { heightsFrom, terrain, visible }: Known): void {
	if (get(pointsHere).has(fileId)) loose.set(fileId, { heightsFrom, terrain, visible });
}

/** What is known of a line whose points are here, whoever has it or had it. */
export const knownLine = (fileId: string): Known | undefined => get(trackRecords).find((t) => t.id === fileId) ?? loose.get(fileId);

/**
 * Deletes the points that nothing here uses. Only once all the account has to say of hikes and routes is applied: a
 * line may have moved to a hike that comes later, and its file may not be had again.
 */
export async function dropLoosePoints(): Promise<void> {
	await dropUnusedPoints();
	loose.clear();
}
