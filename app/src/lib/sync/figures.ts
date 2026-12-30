/**
 * Puts right the figures an older build measured, or read from terrain put right since, once each: a track's
 * own, and those kept with a hike.
 *
 * Runs after a sync has read the account, on records with nothing waiting: they are then as the account has
 * them. One put right keeps its `updatedAt`, and last write wins, so it takes the place of that same version
 * and never of a change made on another phone, before or since.
 */
import { get } from 'svelte/store';
import { getMeta, setMeta } from '../journal/db';
import { applyServerHike, hikes } from '../journal/store';
import { trackOf, withWalked } from '../hike/summary-view';
import type { HikeSummary } from '../hike/summary';
import { whenArchivesFound } from '../map/tiles';
import { trackRegion } from '../tracks/layer';
import { applyServerTrack, FIGURES, loadTracks, measure, oldHeights, rereadHeights, trackRecords, wantsMapHeights } from '../tracks/store';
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
		const t = get(trackRecords).find((x) => x.id === id);
		if (!t || t.heightsFrom !== 'map' || t.owner !== me || t.pending || t.deleted || t.needsFile) continue;
		const region = trackRegion(t);
		if (!region) continue;
		const read = terrainReader(region);
		if (oldHeights(t, read.terrain) && (await rereadHeights(id, read))) waiting = true;
	}
	// With the map's heights only: a recording without them yet is measured when it gets them.
	for (const t of get(trackRecords)) {
		if (t.heightsFrom !== 'map' || t.figures === FIGURES || t.owner !== me || t.pending || t.deleted || t.needsFile) continue;
		stillSignedInAs(me);
		const { distanceM, ascentM, movingS } = measure(t);
		await applyServerTrack(t.id, (c) => {
			if (!c || c.segments !== t.segments && c.segments.length !== t.segments.length || c.pending || c.deleted) return undefined;
			if (same(c.distanceM, distanceM) && same(c.ascentM, ascentM) && same(c.movingS, movingS)) return { ...c, figures: FIGURES };
			if (!c.syncError) waiting = true;
			return { ...c, distanceM, ascentM, movingS, figures: FIGURES, pending: !c.syncError };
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
		// Again for a track whose heights were read again.
		const mark = track.terrain ? `${id} ${track.terrain.slice(0, 8)}` : id;
		if (done.has(mark)) continue;
		const { actual, pace, profile } = withWalked(h.summary, track);
		const summary = { ...h.summary, actual, pace, profile };
		if (!sameFigures(h.summary, summary)) {
			await applyServerHike({ ...h, summary, pending: true });
			waiting = true;
		}
		done.add(mark);
	}
	if (done.size > before) await setMeta(key, [...done]);
	return waiting;
}
