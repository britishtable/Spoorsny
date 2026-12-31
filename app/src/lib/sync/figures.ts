/**
 * Puts right the figures an older build measured, or read from terrain put right since, once each: those of a hike
 * with its line, its summary's with them, and those of a route to follow.
 *
 * Runs after a sync has read the account, on records with nothing waiting: they are then as the account has
 * them. One put right keeps its `updatedAt`, and last write wins, so it takes the place of that same version
 * and never of a change made on another phone, before or since. Only a device on the terrain this build lists
 * sends any read from terrain, and never over figures measured as well or better: each says what it was measured on
 * and how. One the account refused is not sent again until its copy is another.
 */
import { get } from 'svelte/store';
import type { HikeSummary } from '../hike/summary';
import { walkedFigures } from '../hike/summary';
import { same, sameFigures } from '../library/figures';
import { whenArchivesFound } from '../map/tiles';
import { trackRegion } from '../tracks/layer';
import { cutTo, samePart } from '../tracks/part';
import {
	applyLine, figuresMark, hikeOfLine, loadTracks, measureLine, oldHeights, repairOf, repairRefused, rereadHeights, wantsMapHeights, wholeLine, wholeLines, type WholeLine
} from '../tracks/store';
import { terrainReader } from '../tracks/terrain-reader';
import { stillSignedInAs } from './errors';

/** Whether the pace and the stops kept with a hike are those of its line. Of another part they are made again as they are read (summaryNow). */
function paceIsRight(kept: HikeSummary, t: WholeLine): boolean {
	if (!samePart(kept.part, t.part)) return true;
	const { actual, pace } = walkedFigures(cutTo(t, t.part), kept.actual.elapsedS);
	return same(actual.stoppedS, kept.actual.stoppedS) && same(pace, kept.pace, 0.011);
}

/** Whether anything now waits to be sent. */
export async function repairFigures(me: string): Promise<boolean> {
	await loadTracks();
	let waiting = false;
	// Which copy of a region is on the phone must be known first.
	await whenArchivesFound();
	for (const { id } of get(wholeLines)) {
		stillSignedInAs(me);
		// Read now, not when the loop began: the hiker may have changed it since.
		const now = () => wholeLine(id);
		// A line that is to have the map's heights is measured when it gets them.
		const settled = (t: WholeLine | undefined): t is WholeLine =>
			!!t && (t.heightsFrom === 'map' || (hikeOfLine(id) !== undefined && !wantsMapHeights(t))) && t.owner === me && !t.pending && !t.needsFile && cutTo(t, t.part).segments.length > 0;
		let t = now();
		if (!settled(t)) continue;
		if (t.heightsFrom === 'map') {
			const region = trackRegion(t);
			if (!region) continue;
			const read = terrainReader(region);
			const { edition } = read;
			// A phone with an older region, or one it cannot name, keeps what it reads to itself.
			if (!read.published || edition === undefined) continue;
			if (oldHeights(t, edition)) {
				if (await rereadHeights(id, read)) waiting = true;
				t = now();
				if (!settled(t)) continue;
			}
			if (t.terrain !== edition) continue;
		}
		const measuredOn = figuresMark(t);
		if ((t.measuredOn ?? 0) >= measuredOn || repairRefused(t, measuredOn)) continue;
		stillSignedInAs(me);
		const { segments, terrain, part } = t;
		const { distanceM, ascentM, movingS } = measureLine(t);
		await applyLine(id, (c) => {
			if (!settled(c) || c.segments.length !== segments.length || !samePart(c.part, part) || c.terrain !== terrain || (c.measuredOn ?? 0) >= measuredOn) return undefined;
			const said = { ...c, measuredOn };
			const kept = hikeOfLine(id)?.summary;
			// A route says nothing of moving: nobody has walked it yet.
			const right = sameFigures(c, { distanceM, ascentM, movingS: hikeOfLine(id) ? movingS : c.movingS }) && (!kept || paceIsRight(kept, c));
			// One already right is not sent only to say so: it is kept here with what it is from.
			if (right) return said;
			if (!c.syncError) waiting = true;
			return { ...said, distanceM, ascentM, movingS, pending: !c.syncError, repairSent: repairOf(c, measuredOn) };
		});
	}
	return waiting;
}
