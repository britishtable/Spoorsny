/**
 * Puts right the figures an older build measured, or read from terrain put right since, once each: a track's
 * own, and those kept with a hike.
 *
 * Runs after a sync has read the account, on records with nothing waiting: they are then as the account has
 * them. One put right keeps its `updatedAt`, and last write wins, so it takes the place of that same version
 * and never of a change made on another phone, before or since. Only a device on the terrain this build lists
 * sends any, and never over figures from newer terrain: each says which it was measured on.
 */
import { get } from 'svelte/store';
import { getMeta, setMeta } from '../journal/db';
import { applyServerHike, hikes } from '../journal/store';
import { trackOf, withWalked } from '../hike/summary-view';
import type { HikeSummary } from '../hike/summary';
import { whenArchivesFound } from '../map/tiles';
import { trackRegion } from '../tracks/layer';
import { applyServerTrack, FIGURES, loadTracks, measure, oldHeights, rereadHeights, trackRecords, wantsMapHeights, type SavedTrack } from '../tracks/store';
import { terrainReader } from '../tracks/terrain-reader';
import { stillSignedInAs } from './errors';

/** The same to the hiker: whole metres and seconds, whatever was rounded on the way. */
const same = (a: number | null | undefined, b: number | null | undefined, off = 1) =>
	a == null || b == null ? (a ?? null) === (b ?? null) : Math.abs(a - b) <= off;

const sameFigures = (a: HikeSummary, b: HikeSummary) =>
	(['distanceM', 'ascentM', 'elapsedS', 'movingS', 'stoppedS'] as const).every((k) => same(a.actual[k], b.actual[k])) &&
	same(a.pace, b.pace, 0.011);

/** Whether anything now waits to be sent. */
export async function repairFigures(me: string): Promise<boolean> {
	await loadTracks();
	let waiting = false;
	// Which copy of a region is on the phone must be known first.
	await whenArchivesFound();
	for (const { id } of get(trackRecords)) {
		stillSignedInAs(me);
		const now = () => get(trackRecords).find((x) => x.id === id);
		const settled = (t: SavedTrack | undefined): t is SavedTrack =>
			// With the map's heights only: a recording without them yet is measured when it gets them.
			!!t && t.heightsFrom === 'map' && t.owner === me && !t.pending && !t.deleted && !t.needsFile;
		let t = now();
		if (!settled(t)) continue;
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
		if (t.terrain !== edition || (t.measuredOn ?? 0) > edition || (t.measuredOn === edition && t.figures === FIGURES)) continue;
		stillSignedInAs(me);
		const { segments } = t;
		const { distanceM, ascentM, movingS } = measure(t);
		await applyServerTrack(id, (c) => {
			if (!settled(c) || c.segments.length !== segments.length || c.terrain !== edition || (c.measuredOn ?? 0) > edition) return undefined;
			const said = { ...c, figures: FIGURES, measuredOn: edition };
			if (same(c.distanceM, distanceM) && same(c.ascentM, ascentM) && same(c.movingS, movingS)) return said;
			if (!c.syncError) waiting = true;
			return { ...said, distanceM, ascentM, movingS, pending: !c.syncError };
		});
	}

	const key = `hikeFigures:${FIGURES}:${me}`;
	const done = new Set(await getMeta<string[]>(key));
	const before = done.size;
	for (const { id } of [...get(hikes).values()]) {
		stillSignedInAs(me);
		// Read now, not when the loop began: the hiker may have changed it since.
		const h = get(hikes).get(id);
		if (!h?.summary || h.owner !== me || h.pending || h.deleted || h.syncError) continue;
		const track = trackOf(h, get(trackRecords));
		if (!track || wantsMapHeights(track)) continue;
		let mark = id;
		if (track.heightsFrom === 'map') {
			const region = trackRegion(track);
			if (!region) continue;
			const { published, edition } = terrainReader(region);
			if (!published || edition === undefined || track.terrain !== edition) continue;
			const has = h.summary.actual.terrain;
			if ((has ?? 0) > edition) continue;
			// Again for a track whose heights were read again, and for a copy that came without saying what it is from.
			mark = `${id} ${edition}`;
			if (has === edition && done.has(mark)) continue;
		} else if (done.has(mark)) continue;
		const { actual, pace, profile } = withWalked(h.summary, track);
		const summary = { ...h.summary, actual, pace, profile };
		const right = sameFigures(h.summary, summary);
		if (!right) waiting = true;
		// One already right is not sent only to say so: it is kept here with what it is from.
		if (!right || actual.terrain !== h.summary.actual.terrain) await applyServerHike({ ...h, summary, pending: !right });
		done.add(mark);
	}
	if (done.size > before) await setMeta(key, [...done]);
	return waiting;
}
