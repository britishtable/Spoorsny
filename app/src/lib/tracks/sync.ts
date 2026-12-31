import { get } from 'svelte/store';
import type { components } from '$lib/api/schema';
import { session, type api } from '$lib/account/session';
import { getMeta, setMeta } from '$lib/journal/db';
import { Offline, problemDetail, request, stillSignedInAs } from '$lib/sync/errors';
import { decodeTrackFile, encodeTrackFile } from './file';
import { simplify } from './simplify';
import { copyOf } from './walked';
import { applyLine, loadTracks, measure, trackRecords, type SavedTrack } from './store';

/**
 * Switched off (HIKES_SYNC in sync/sync.ts), all but fetching the points of a line that is still without them.
 *
 * The device's tracks on the account. A track goes up in two steps: its file (every point, gzipped) to
 * storage through a signed URL, then its record (the figures and a simplified line) to the
 * server, which refuses a live record whose file is not there. Coming back, the record lands
 * first and the file follows.
 *
 * Nothing here ever drops a track's points: a record from the server only takes over the
 * figures, and a downloaded file only fills a track that has no points.
 */

/** The one a line is of is a hike or a route now, and is neither made nor deleted here: null, like undefined, leaves it. */
const applyServerTrack = (id: string, fn: (c: SavedTrack | undefined) => SavedTrack | null | undefined) => applyLine(id, (c) => fn(c) ?? undefined);

type Client = NonNullable<ReturnType<typeof api>>;
type ServerTrack = components['schemas']['Track'];
type TrackWrite = components['schemas']['TrackWrite'];

const FILE_MISSING = 'Upload the track file first.';
const BACKOFF_MS = 30_000;
const MAX_BACKOFF_MS = 60 * 60_000;
const MAX_NAME = 120;
const PAGE = 500;

const iso = (ms: number) => new Date(ms).toISOString();
/** Instants compare as times: the server may drop zero millis. */
const time = (s: string) => Date.parse(s);
const record = (id: string) => get(trackRecords).find((t) => t.id === id);

function toWrite(t: SavedTrack): TrackWrite {
	const base = {
		name: t.name.slice(0, MAX_NAME),
		source: t.source === 'recorded' ? 'RECORDED' : 'IMPORTED',
		addedAt: Number.isFinite(t.addedAt) ? iso(t.addedAt) : t.updatedAt,
		updatedAt: t.updatedAt,
		deleted: t.deleted
	} as const;
	// A tombstone may be the server's first sight of the track (a create as a tombstone), so it
	// still passes the server's checks: a name, source and time, and no figures to refuse.
	if (t.deleted) {
		return { ...base, startedAt: null, endedAt: null, distanceM: 0, ascentM: null, movingS: null, bbox: null, line: null, terrain: null };
	}
	const line = simplify(t.segments);
	return {
		...base,
		startedAt: t.startedAt === null ? null : iso(t.startedAt),
		endedAt: t.endedAt === null ? null : iso(t.endedAt),
		distanceM: t.distanceM,
		ascentM: t.ascentM,
		movingS: t.movingS,
		bbox: t.bbox.every(Number.isFinite) ? [...t.bbox] : null,
		line: line.length ? line : null,
		// 0: from the map, and not known which.
		terrain: t.measuredOn ?? (t.heightsFrom === 'map' ? 0 : null)
	};
}

/** Without the fields that only mean something while a track waits to sync. */
function settled(t: SavedTrack): SavedTrack {
	const out = { ...t };
	delete out.syncError;
	delete out.nextTryAt;
	delete out.attempts;
	return out;
}

/**
 * The server's record over what the phone has: its figures win, the phone keeps its points,
 * marks and whether the track is drawn. A track with no points here waits for its file.
 */
function fromServer(s: ServerTrack, me: string, local: SavedTrack | undefined): SavedTrack {
	const keep = local && !local.deleted ? local : undefined;
	// The points changed here and their file has not gone up yet: a newer record from elsewhere
	// takes over the name and the clock, never the points or the figures measured from them. Not so where all
	// that changed is the map's heights, and the account's figures are better.
	const outdone = keep?.heightsFrom === 'map' && (s.terrain ?? 0) > (keep.measuredOn ?? 0);
	if (keep && !outdone && keep.pending && !keep.uploaded && keep.segments.length > 0) {
		const later = time(s.updatedAt) > time(keep.updatedAt);
		return {
			...keep,
			owner: me,
			name: later ? s.name : keep.name,
			updatedAt: later ? new Date(s.updatedAt).toISOString() : keep.updatedAt
		};
	}
	const measuredOn = s.terrain ?? undefined;
	const updatedAt = new Date(s.updatedAt).toISOString();
	const segments = keep?.segments ?? [];
	const bbox = s.bbox?.length === 4 ? (s.bbox as SavedTrack['bbox']) : (keep?.bbox ?? measure({ segments }).bbox);
	return settled({
		...(keep ?? {}),
		id: s.id,
		name: s.name,
		source: s.source === 'RECORDED' ? 'recorded' : 'imported',
		addedAt: time(s.addedAt),
		startedAt: s.startedAt === null ? null : time(s.startedAt),
		endedAt: s.endedAt === null ? null : time(s.endedAt),
		distanceM: s.distanceM,
		ascentM: s.ascentM,
		movingS: s.movingS,
		bbox,
		segments,
		marks: keep?.marks ?? [],
		visible: keep?.visible ?? true,
		updatedAt,
		deleted: false,
		owner: me,
		pending: false,
		uploaded: true,
		needsFile: segments.length === 0,
		// What the figures were measured on comes with them, or is not known: never what was here before.
		measuredOn,
		// Sent for the very copy that came: it was refused.
		repairSent: keep?.repairSent?.of === copyOf(updatedAt, measuredOn) ? keep.repairSent : undefined,
		// An imported track's figures are from the map only where its points had no heights of their own.
		...(measuredOn !== undefined && s.source === 'IMPORTED' && { heightsFrom: 'map' as const })
	});
}

/** A failed upload: wait 30 s, then twice as long after each further failure, at most an hour. */
async function backOff(id: string): Promise<void> {
	await applyServerTrack(id, (c) => {
		if (!c) return undefined;
		const attempts = c.attempts ?? 0;
		return { ...c, attempts: attempts + 1, nextTryAt: Date.now() + Math.min(BACKOFF_MS * 2 ** attempts, MAX_BACKOFF_MS) };
	});
}

/** The server refused this version of the track: keep it, say why, and stop sending it. */
async function refuse(sent: SavedTrack, detail: string): Promise<void> {
	await applyServerTrack(sent.id, (c) =>
		c && c.updatedAt === sent.updatedAt && c.deleted === sent.deleted ? { ...c, pending: false, syncError: detail } : undefined);
}

/** Puts the track's file in storage. False when it didn't get there (and the track waits). */
async function upload(client: Client, me: string, sent: SavedTrack): Promise<boolean> {
	// The file is made first: the signed URL accepts exactly its size and nothing larger.
	const body = await encodeTrackFile(sent);
	const res = await request(() =>
		client.POST('/api/v1/tracks/{id}/upload', { params: { path: { id: sent.id } }, body: { bytes: body.size } }));
	stillSignedInAs(me);
	const status = res.response.status;
	if (!res.data?.url) {
		if (status === 400 || status === 409) await refuse(sent, problemDetail(res.error, "The server didn't accept this line."));
		else if (status === 401) throw new Error(`POST ${status}`); // the session has already decided
		else await backOff(sent.id);
		return false;
	}
	const signed = res.data;
	const put = await request(() => fetch(signed.url!, { method: 'PUT', headers: signed.headers ?? {}, body }));
	if (!put.ok) {
		await backOff(sent.id);
		return false;
	}
	// The file is under `me` now: claim the track, even if the user signed out meanwhile. Only
	// the version that was sent counts as uploaded; one changed in flight goes up again.
	await applyServerTrack(sent.id, (c) => {
		if (!c) return undefined;
		const next = settled({ ...c, owner: c.owner ?? me });
		if (c.updatedAt === sent.updatedAt && !c.deleted) next.uploaded = true;
		if (c.syncError) next.syncError = c.syncError;
		return next;
	});
	stillSignedInAs(me);
	return true;
}

/** Sends each track of `me` (or of no account) that waits to sync, file first. */
export async function pushTracks(client: Client, me: string): Promise<void> {
	await loadTracks();
	const queue = get(trackRecords).filter((t) =>
		t.pending &&
		(t.owner === null || t.owner === me) &&
		// A record without its points would send an empty line: it waits for its file.
		(t.deleted || !t.needsFile) &&
		(t.deleted || (t.nextTryAt ?? 0) <= Date.now()));
	for (const queued of queue) {
		if (!queued.deleted && !queued.uploaded) {
			if (queued.segments.length === 0) continue;
			if (!(await upload(client, me, queued))) continue;
		}
		const sent = record(queued.id);
		if (!sent || !sent.pending || (!sent.deleted && !sent.uploaded)) continue;
		const res = await request(() =>
			client.PUT('/api/v1/tracks/{id}', { params: { path: { id: sent.id } }, body: toWrite(sent) }));
		if (res.data) {
			const s = res.data;
			await applyServerTrack(sent.id, (c) => {
				if (!c) return undefined;
				// A tombstone on the server is final: this one, or a delete from another phone.
				if (s.deleted) return null;
				if (c.updatedAt === sent.updatedAt && c.deleted === sent.deleted) return fromServer(s, me, c);
				// Changed while in flight: the answer is already stale. Claim it and keep it queued.
				return { ...c, owner: me };
			});
			stillSignedInAs(me);
			continue;
		}
		stillSignedInAs(me);
		const status = res.response.status;
		const detail = problemDetail(res.error, "The server didn't accept this line.");
		if (status === 409 && detail === FILE_MISSING) {
			// Storage lost it, or it never got there: the next run uploads it again.
			await applyServerTrack(sent.id, (c) => c && { ...c, uploaded: false });
		} else if (status === 400 || status === 409) {
			await refuse(sent, detail);
		} else if (status === 401) {
			throw new Error(`PUT ${status}`); // the session has already decided
		} else {
			// The server failed this one: it waits its turn, and the next track goes on.
			await backOff(sent.id);
		}
	}
}

/**
 * Fetches a track's file and gives the track its points. Only fills a track of `me` that has
 * none: points already on the phone are never replaced. True when the track has its points
 * afterwards (saved now, or already there); false when it could not get them, to try again.
 * Throws Offline when there is no signal.
 */
export async function downloadTrackFile(client: Client, me: string, id: string): Promise<boolean> {
	const empty = (t: SavedTrack | undefined): t is SavedTrack =>
		!!t && !t.deleted && t.owner === me && (t.needsFile === true || t.segments.length === 0);
	await loadTracks();
	const before = record(id);
	if (!before || before.deleted || before.owner !== me) return false;
	if (!empty(before)) return true;
	try {
		const res = await request(() => client.GET('/api/v1/tracks/{id}/file', { params: { path: { id } } }));
		if (!res.data?.url) return false;
		const signed = res.data;
		const got = await request(() => fetch(signed.url!, { headers: signed.headers ?? {} }));
		if (!got.ok) return false;
		const file = await decodeTrackFile(await got.blob());
		if (get(session)?.id !== me || file.segments.length === 0) return false;
		const saved = await applyServerTrack(id, (c) => {
			if (!empty(c)) return undefined;
			const bbox = c.bbox.every(Number.isFinite) ? c.bbox : measure(file).bbox;
			const from = file.heightsFrom ?? (c.source === 'imported' ? c.heightsFrom : undefined);
			return { ...c, segments: file.segments, marks: file.marks, heightsFrom: from, terrain: file.terrain, mapHeights: undefined, needsFile: false, bbox };
		});
		return !!saved;
	} catch (e) {
		if (e instanceof Offline) throw e;
		return false;
	}
}

/** Takes the account's changes since last time, then fetches the files of tracks still without points. */
export async function pullTracks(client: Client, me: string): Promise<void> {
	await loadTracks();
	const key = `trackCursor:${me}`;
	let since = (await getMeta<number>(key)) ?? 0;
	for (;;) {
		const res = await request(() => client.GET('/api/v1/tracks', { params: { query: { since, limit: PAGE } } }));
		stillSignedInAs(me);
		if (!res.data) throw new Error(`GET ${res.response.status}`);
		for (const s of res.data.tracks) {
			await applyServerTrack(s.id, (local) => {
				// Never touch another account's record.
				if (local && local.owner !== null && local.owner !== me) return undefined;
				// A delete is final, whichever is the later: the account's own, whatever waits to go up here,
				// and one made here that the account has not been told of yet.
				if (s.deleted) return local ? null : undefined;
				if (local?.deleted) return undefined;
				// Nor a newer edit waiting to go up.
				if (local && local.pending && time(s.updatedAt) < time(local.updatedAt)) return undefined;
				return fromServer(s, me, local);
			});
		}
		since = res.data.next;
		await setMeta(key, since);
		if (!res.data.hasMore) break;
	}
	for (const t of get(trackRecords).filter((x) => x.needsFile && !x.deleted && x.owner === me)) {
		await downloadTrackFile(client, me, t.id);
		stillSignedInAs(me);
	}
}
