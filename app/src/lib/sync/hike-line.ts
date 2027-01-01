import { get } from 'svelte/store';
import type { components } from '$lib/api/schema';
import { api, session } from '$lib/account/session';
import type { Hike, HikeLine } from '$lib/data/types';
import { applyServerHike, hikeName, hikes } from '$lib/journal/store';
import { pointsHere } from '$lib/library/points';
import { decodeTrackFile, encodeTrackFile } from '$lib/tracks/file';
import { applyLine, measureLine } from '$lib/tracks/store';
import { Offline, problemDetail, request, stillSignedInAs, Stop } from './errors';

/**
 * The file of a line, a hike's or a route to follow's (library/routes-sync.ts), every point of it gzipped, on its way
 * to the account's storage and back. A hike's goes up before the hike: the account takes a line only once its file is there, and saves the rest without it. Nothing
 * here drops a point: a file that comes down only fills a line that has none.
 */

type Signed = components['schemas']['Signed'];
type Line = Parameters<typeof encodeTrackFile>[0];

/** The account's words for a line that is another hike's. */
export const LINE_TAKEN = 'Another hike has that line.';
/**
 * This phone's own reason, kept as `refused`: the part the hike is here and the part that the hike made for its recording
 * was cut to elsewhere have nothing in common, so nothing of the line may be shown. It is not sent, and its file is not tried,
 * until either part is moved (takeLeftParts in sync.ts).
 */
export const NOTHING_IN_BOTH = 'Nothing of the line is in both parts.';
/** What the account may say in refusing a line's file, and what the hiker is told. */
const REFUSALS: [RegExp, string][] = [
	[/^Nothing of the line is in both parts/, 'Where it starts and ends here, and where its recording was cut on another phone, have nothing in common.'],
	[/^Another hike has that line/, 'Another hike already has this line.'],
	[/file is: at most \d+ MB/, 'This recording is too big to keep on your account.'],
	[/routes fill the \d+ MB/, 'Your account is full.']
];
const HELD: Record<Exclude<HikeLine['held'], undefined | 'shared'>, string> = {
	unverified: 'Verify your email address to keep lines on your account.',
	'too-many': 'Too many uploads for now. It will be tried again later.'
};
/** Why a line is not on the account, as the hiker is told it: the account's own words may be a developer's. One held as its hike was shared is told of on the hike itself (notTakenWords in journal/store.ts). */
export function lineProblem(line: HikeLine | null): string | undefined {
	if (line?.refused) return REFUSALS.find(([words]) => words.test(line.refused!))?.[1] ?? 'The account would not take it.';
	return line?.held && line.held !== 'shared' ? HELD[line.held] : undefined;
}

const BACKOFF_MS = 30_000;
const MAX_BACKOFF_MS = 60 * 60_000;

/** After a failed upload: wait 30 s, then twice as long after each further failure, at most an hour. */
export function backedOff(attempts = 0): { attempts: number; nextTryAt: number } {
	return { attempts: attempts + 1, nextTryAt: Date.now() + Math.min(BACKOFF_MS * 2 ** attempts, MAX_BACKOFF_MS) };
}

/** What became of a file: `refused` with the account's reason, `failed` to be tried after a wait (`held`: for what), as where only storage is out of reach: asking for the link counted towards the uploads of an hour. */
export type Sent = { is: 'uploaded' } | { is: 'failed'; held?: HikeLine['held'] } | { is: 'refused'; why: string };

/** Puts a line's file in storage, by the link `sign` gives for its size. Throws with no signal, and once signed out. */
export async function sendFile(
	me: string, line: Line, sign: (bytes: number) => Promise<{ data?: Signed; error?: unknown; response: Response }>,
	refused = "The server didn't accept this line."
): Promise<Sent> {
	// Made first: the link takes exactly its size.
	const body = await encodeTrackFile(line);
	const res = await request(() => sign(body.size));
	stillSignedInAs(me);
	const { status } = res.response;
	if (!res.data?.url) {
		if (status === 401) throw new Error(`POST ${status}`); // the session has already decided
		if (status === 400 || status === 409) return { is: 'refused', why: problemDetail(res.error, refused) };
		return { is: 'failed', held: status === 403 ? 'unverified' : status === 429 ? 'too-many' : undefined };
	}
	const { url, headers } = res.data;
	try {
		return { is: (await fetch(url, { method: 'PUT', headers: headers ?? {}, body })).ok ? 'uploaded' : 'failed' };
	} catch {
		return { is: 'failed' };
	}
}

/** A line's file from storage, by the link `sign` gives; null when it cannot be had now. Throws where the account is out of reach. */
export async function fetchFile(
	me: string, sign: () => Promise<{ data?: Signed; response: Response }>
): Promise<Awaited<ReturnType<typeof decodeTrackFile>> | null> {
	const res = await request(sign);
	stillSignedInAs(me);
	if (!res.data?.url) return null;
	const { url, headers } = res.data;
	// Only storage is out of reach: this file waits, and the run goes on.
	const got = await fetch(url, { headers: headers ?? {} }).catch(() => null);
	if (!got?.ok) return null;
	const file = await decodeTrackFile(await got.blob());
	stillSignedInAs(me);
	return file.segments.length ? file : null;
}

/** Writes what `fn` makes of the hike as it is now, if it still has that line. */
async function change(id: string, fileId: string, fn: (h: Hike & { line: HikeLine }) => Hike): Promise<void> {
	const h = get(hikes).get(id);
	if (h && !h.deleted && h.line?.fileId === fileId) await applyServerHike(fn({ ...h, line: { ...h.line } }));
}

/**
 * Sends the file of a hike's line. `later`: it could not go now, and waits. `refused`: the account will not have it,
 * and why is kept with the line; it is tried again after a wait, as room may be made. The hike itself goes either way.
 */
export async function uploadLine(hike: Hike): Promise<'uploaded' | 'later' | 'refused'> {
	const client = api();
	const me = get(session)?.id;
	const { line } = hike;
	const points = line && get(pointsHere).get(line.fileId);
	if (!client || !me || !line || !points) return 'later';
	const { fileId } = line;
	const { source, heightsFrom, terrain } = line;
	const sent = await sendFile(me, { ...points, name: hikeName(hike), source, heightsFrom, terrain }, (bytes) =>
		client.POST('/api/v2/hikes/{id}/line/upload', { params: { path: { id: hike.id } }, body: { bytes, fileId } }));
	if (sent.is === 'failed') {
		await change(hike.id, fileId, (h) => {
			const { held: _h, ...line } = h.line;
			return { ...h, line: { ...line, ...backedOff(line.attempts), ...(sent.held && { held: sent.held }) } };
		});
		return 'later';
	}
	if (sent.is === 'refused') {
		await change(hike.id, fileId, (h) => {
			const { held: _h, ...line } = h.line;
			const next = { ...h, line: { ...line, ...backedOff(line.attempts) } };
			// The hike made for a recording that the hiker's own hike has: nothing for them to do.
			if (sent.why !== LINE_TAKEN || h.id !== fileId) next.line.refused = sent.why;
			return next;
		});
		return 'refused';
	}
	// The file is under `me` now: claim the hike, even if they signed out meanwhile. Only these very points
	// count as sent; a line changed on the way goes up again.
	await change(hike.id, fileId, (h) => {
		const next = { ...h, owner: h.owner ?? me };
		if (get(pointsHere).get(fileId)?.segments !== points.segments) return next;
		// The count of tries stays until the account answers with the line: storage may lose the file yet.
		const { nextTryAt: _n, refused: _r, held: _h, ...rest } = h.line;
		return { ...next, line: { ...rest, uploaded: true, untaken: true }, pending: true };
	});
	stillSignedInAs(me);
	return 'uploaded';
}

/**
 * Fetches the file of a line that is here without its points, and gives it them; points already here are never
 * replaced. Leaves the line waiting where the file cannot be had. Throws where the account is out of reach, and once signed out.
 */
export async function downloadLine(hike: Hike): Promise<void> {
	const client = api();
	const me = get(session)?.id;
	if (!client || !me || hike.owner !== me || !hike.line) return;
	await fetchLine(me, hike.line.fileId, () => client.GET('/api/v2/hikes/{id}/line/file', { params: { path: { id: hike.id } } }));
}

/** Gives a line of `me`'s that is here without its points those of its file, by the link `sign` gives (downloadLine). */
export async function fetchLine(me: string, fileId: string, sign: Parameters<typeof fetchFile>[1]): Promise<void> {
	if (get(pointsHere).has(fileId)) return;
	try {
		const file = await fetchFile(me, sign);
		if (!file) return;
		await applyLine(fileId, (c) => {
			if (c.segments.length || c.owner !== me) return undefined;
			const bbox = c.bbox.every(Number.isFinite) ? c.bbox : measureLine({ ...c, segments: file.segments, mapHeights: undefined }).bbox;
			const heightsFrom = file.heightsFrom ?? (c.source === 'imported' ? c.heightsFrom : undefined);
			return { ...c, segments: file.segments, marks: file.marks, heightsFrom, terrain: file.terrain, mapHeights: undefined, needsFile: false, bbox };
		});
	} catch (e) {
		if (e instanceof Offline || e instanceof Stop) throw e;
		// A file that cannot be read or kept: asked for again with the next sync.
	}
}
