import { get } from 'svelte/store';
import type { components } from '$lib/api/schema';
import { api, session } from '$lib/account/session';
import type { OwnRoute } from '$lib/data/types';
import { getMeta, setMeta } from '$lib/journal/db';
import { hikes, journalLoaded } from '$lib/journal/store';
import { Offline, problemDetail, request, stillSignedInAs, Stop } from '$lib/sync/errors';
import { backedOff, fetchLine, sendFile } from '$lib/sync/hike-line';
import { knownLine, loosen } from '$lib/sync/loose-points';
import { measure } from '$lib/tracks/measure';
import { simplify } from '$lib/tracks/simplify';
import { applyLine } from '$lib/tracks/store';
import { copyOf } from '$lib/tracks/walked';
import { sameFigures } from './figures';
import { pointsHere } from './points';
import { applyRoute, loadRoutes, ownRouteRecords } from './routes';

/**
 * The routes to follow on the account. A route goes up in two steps: its file (every point, gzipped) to storage, then
 * its record (the figures and a simplified line), which the account refuses while the file is not there. Coming back,
 * the record lands first and the file follows.
 *
 * Nothing here ever drops the points of a live route. Those of one the account took away stay until all it has to say
 * is applied, as a hike may have the line now (sync/loose-points.ts).
 */

type ServerRoute = components['schemas']['OwnRoute'];
type RouteWrite = components['schemas']['OwnRouteWrite'];

/** The account's words for a record whose file is not in storage. */
const FILE_MISSING = "Upload the route's file first.";
const REFUSED = "The server didn't accept this route.";
const MAX_NAME = 120;
const PAGE = 500;

/** Instants compare as times: the server may drop zero millis. */
const time = (s: string) => Date.parse(s);
const record = (id: string) => get(ownRouteRecords).find((r) => r.id === id);
/** Whether a live hike here, anybody's, has the line. */
const walked = (id: string) => [...get(hikes).values()].some((h) => !h.deleted && h.line?.fileId === id);
const hasPoints = (id: string) => get(pointsHere).has(id);

/** The server body, field by field: whether the route is drawn, and all else that is this phone's own, never leaves it. */
function toWrite(r: OwnRoute): RouteWrite {
	const base = {
		name: r.name.slice(0, MAX_NAME), source: r.source === 'recorded' ? 'RECORDED' : 'IMPORTED',
		addedAt: Number.isFinite(r.addedAt) ? new Date(r.addedAt).toISOString() : r.updatedAt, updatedAt: r.updatedAt, deleted: r.deleted
	} as const;
	// A tombstone may be the account's first sight of the route, so it still has all that is required, and nothing to refuse.
	if (r.deleted) return { ...base, distanceM: 0, ascentM: null, bbox: null, line: null, terrain: null };
	const line = simplify(get(pointsHere).get(r.id)?.segments ?? []);
	return {
		...base, distanceM: r.distanceM, ascentM: r.ascentM === null ? null : Math.round(r.ascentM),
		bbox: r.bbox.every(Number.isFinite) ? [...r.bbox] : null, line: line.length ? line : null,
		// 0: from the map, and not known which.
		terrain: r.measuredOn ?? (r.heightsFrom === 'map' ? 0 : null)
	};
}

/**
 * The account's copy as this phone keeps it; `own` is this phone's. Its points and whether it is drawn are this
 * phone's, and its figures too unless the account's were measured better. `pending` where this phone has something
 * that the account has not.
 */
function fromServer(s: ServerRoute, own: OwnRoute | undefined, me: string): OwnRoute {
	const here = hasPoints(s.id);
	const known = own ?? (here ? knownLine(s.id) : undefined);
	const [mine, given] = [own?.measuredOn ?? -1, s.terrain ?? -1];
	// Changed here since the account had them: they go up again. Not so where all that changed is the map's heights, and
	// the account's figures are better.
	const outdone = own?.heightsFrom === 'map' && given > mine;
	const waits = own !== undefined && here && !own.uploaded && !outdone;
	const keeps = own !== undefined && given <= mine;
	const r: OwnRoute = {
		id: s.id, name: s.name, source: s.source === 'RECORDED' ? 'recorded' : 'imported', addedAt: time(s.addedAt),
		distanceM: keeps ? own.distanceM : s.distanceM, ascentM: keeps ? own.ascentM : s.ascentM,
		bbox: s.bbox?.length === 4 ? (s.bbox as OwnRoute['bbox']) : (own?.bbox ?? measure(get(pointsHere).get(s.id) ?? { segments: [] }).bbox),
		visible: known?.visible ?? true, updatedAt: new Date(s.updatedAt).toISOString(), deleted: false, owner: me, pending: false, uploaded: !waits
	};
	if (own?.seq !== undefined) r.seq = own.seq;
	if (known?.heightsFrom) r.heightsFrom = known.heightsFrom;
	if (known?.terrain !== undefined) r.terrain = known.terrain;
	// An imported route's figures are from the map only where its points had no heights of their own.
	if (s.terrain !== null && (s.terrain === 0 || s.terrain >= 100) && r.source === 'imported') r.heightsFrom = 'map';
	// What the figures were measured on comes with them.
	const measuredOn = keeps ? own.measuredOn : (s.terrain ?? undefined);
	if (measuredOn !== undefined) r.measuredOn = measuredOn;
	if (!here) r.needsFile = true;
	if (waits) {
		r.pending = own.pending;
		if (own.syncError !== undefined) r.syncError = own.syncError;
		if (own.held !== undefined) r.held = own.held;
		if (own.attempts !== undefined) r.attempts = own.attempts;
		if (own.nextTryAt !== undefined) r.nextTryAt = own.nextTryAt;
	}
	if (keeps && mine > given) {
		const of = copyOf(r.updatedAt, s.terrain ?? undefined);
		// Sent for the very copy that came: it was refused.
		if (own.repairSent?.of === of && own.repairSent.to === mine) r.repairSent = own.repairSent;
		else if (!sameFigures({ ...own, movingS: null }, { ...s, movingS: null })) Object.assign(r, { pending: true, repairSent: { of, to: mine } });
	}
	return r;
}

/** Without the fields that only mean something while a route waits to sync. */
function settled(r: OwnRoute): OwnRoute {
	const { syncError: _e, held: _h, nextTryAt: _n, attempts: _a, ...rest } = r;
	return rest;
}

/** Writes the account's copy in the place of the route here. */
async function keep(s: ServerRoute, me: string, own: OwnRoute | undefined): Promise<OwnRoute> {
	const next = fromServer(s, own, me);
	await applyRoute(s.id, () => next);
	// Heights now known to be the map's are made sound, as every change of a line has them (applyLine).
	if (next.heightsFrom && own && !own.heightsFrom && !next.needsFile) await applyLine(s.id, (c) => ({ ...c }));
	return next;
}

/** The account has it no more: it goes from here, and its points once it is known that no hike has them (dropLoosePoints). */
async function goes(r: OwnRoute): Promise<void> {
	loosen(r.id, r);
	await applyRoute(r.id, (c) => (c ? null : undefined), undefined, { keepPoints: true });
}

/** A failed try: it waits before the next, for what `more` says. */
const backOff = (id: string, more: Pick<Partial<OwnRoute>, 'held' | 'uploaded'> = {}) => applyRoute(id, (c) => {
	if (!c) return undefined;
	const { held: _h, ...rest } = c;
	return { ...rest, ...backedOff(c.attempts), ...more };
});

/** The server refused this copy of the route: it is kept, with why, and not sent again until it changes or the next sign-in. */
const refuse = (sent: OwnRoute, why: string) => applyRoute(sent.id, (c) =>
	c && c.updatedAt === sent.updatedAt && c.deleted === sent.deleted ? { ...settled(c), pending: false, syncError: why } : undefined);

/** Puts the route's file in storage. False when it did not get there: the route then waits, or says why. */
async function upload(client: NonNullable<ReturnType<typeof api>>, me: string, r: OwnRoute): Promise<boolean> {
	const points = get(pointsHere).get(r.id);
	if (!points) return false;
	const { name, source, heightsFrom, terrain } = r;
	const sent = await sendFile(me, { ...points, name, source, heightsFrom, terrain }, (bytes) =>
		client.POST('/api/v2/routes/{id}/upload', { params: { path: { id: r.id } }, body: { bytes } }), REFUSED);
	if (sent.is === 'refused') await refuse(r, sent.why);
	else if (sent.is === 'failed') await backOff(r.id, sent.held && { held: sent.held });
	if (sent.is !== 'uploaded') return false;
	// The file is under `me` now: claim the route, even if they signed out meanwhile. Only these very points
	// count as sent; ones changed on the way go up again.
	await applyRoute(r.id, (c) => {
		if (!c) return undefined;
		const next = { ...c, owner: c.owner ?? me };
		if (c.deleted || get(pointsHere).get(r.id)?.segments !== points.segments) return next;
		// The failures in a row end only once the record is taken: storage may lose the file each time it goes up.
		return { ...settled(next), uploaded: true, ...(c.attempts !== undefined && { attempts: c.attempts }) };
	});
	stillSignedInAs(me);
	return true;
}

/** Sends one route, file first. */
async function push(client: NonNullable<ReturnType<typeof api>>, me: string, id: string): Promise<void> {
	// Read now: the hiker may have changed it, or walked it, since the queue was made.
	const queued = record(id);
	if (!queued?.pending) return;
	if (!queued.deleted && !queued.uploaded && !(await upload(client, me, queued))) return;
	const sent = record(id);
	if (!sent?.pending || (!sent.deleted && !sent.uploaded)) return;
	const res = await request(() => client.PUT('/api/v2/routes/{id}', { params: { path: { id } }, body: toWrite(sent) }));
	const current = record(id);
	if (res.data) {
		const s = res.data;
		// The account holds it under `me` now: said here even if they signed out meanwhile.
		// A tombstone there is final: this one, or a delete or "I walked this" on another phone.
		if (current && s.deleted) await goes(current);
		else if (current && current === sent) await keep(s, me, current);
		// Changed while in flight: the answer is already stale. Claim it and keep it queued.
		else if (current) await applyRoute(id, (c) => c && { ...c, owner: me });
		stillSignedInAs(me);
		return;
	}
	stillSignedInAs(me);
	const { status } = res.response;
	const why = problemDetail(res.error, REFUSED);
	// Storage lost it, or it never got there: it goes up again, after a wait.
	if (status === 409 && why === FILE_MISSING) await backOff(id, { uploaded: false });
	else if (status === 400 || status === 409) await refuse(sent, why);
	else if (status === 401) throw new Error(`PUT ${status}`); // the session has already decided
	else await backOff(id);
}

/**
 * A route that a hike took (givenUp), when that hike was deleted or lost its line before the account heard of it: the
 * account still has the route, and is now told that it is gone. Safe where it was told: a stored tombstone stays as it
 * is, and a file that a live hike has is kept.
 */
async function sendGivenUp(me: string): Promise<void> {
	// Until the hikes are read, nothing says which lines they have.
	if (!get(journalLoaded)) return;
	for (const r of get(ownRouteRecords)) {
		if (!r.deleted || r.pending || r.syncError !== undefined || r.owner !== me || walked(r.id)) continue;
		await applyRoute(r.id, (c) => (c?.deleted && !walked(r.id) ? { ...c, pending: true } : undefined));
	}
}

/** Sends each route of `me` (or of no account) that waits to sync. One that fails as none should holds back no other; the first such failure is thrown at the end. */
export async function pushRoutes(me: string): Promise<void> {
	const client = api();
	if (!client) return;
	await loadRoutes();
	await sendGivenUp(me);
	const queue = get(ownRouteRecords).filter((r) =>
		r.pending && (r.owner === null || r.owner === me) &&
		// One without its points would be sent with no line: it waits for its file.
		(r.deleted || (hasPoints(r.id) && (r.nextTryAt ?? 0) <= Date.now())));
	const failures: unknown[] = [];
	for (const { id } of queue) {
		try {
			await push(client, me, id);
		} catch (e) {
			if (e instanceof Offline || e instanceof Stop) throw e;
			failures.push(e);
		}
	}
	if (failures.length) throw failures[0];
}

/**
 * Fetches the file of a route that is here without its points, and gives it them; points already here are never
 * replaced. Leaves the route waiting where the file cannot be had. Throws where the account is out of reach, and once signed out.
 */
export async function downloadRouteFile(route: OwnRoute): Promise<void> {
	const client = api();
	const me = get(session)?.id;
	if (!client || !me || route.owner !== me || route.deleted) return;
	await fetchLine(me, route.id, () => client.GET('/api/v2/routes/{id}/file', { params: { path: { id: route.id } } }));
}

/** Takes the account's changes since last time, then the files of routes still without their points. True when a route now waits to be sent. */
export async function pullRoutes(me: string): Promise<boolean> {
	const client = api();
	if (!client) return false;
	await loadRoutes();
	const key = `routeCursor:${me}`;
	// From the first at first, not from where the tracks they were had been read to: the account counted no change when
	// it made routes of them, so one this phone never had, or let go of, would stay unheard of.
	let since = (await getMeta<number>(key)) ?? 0;
	let waiting = false;
	for (;;) {
		const res = await request(() => client.GET('/api/v2/routes', { params: { query: { since, limit: PAGE } } }));
		stillSignedInAs(me);
		if (!res.data) throw new Error(`GET ${res.response.status}`);
		for (const s of res.data.routes) {
			const local = record(s.id);
			// Never another account's record.
			if (local && local.owner !== null && local.owner !== me) continue;
			// A delete is final, whichever is the later: the account's own, and one made here that it has not heard of.
			if (s.deleted) {
				if (local) await goes(local);
				continue;
			}
			if (local?.deleted) continue;
			// Walked on this phone, and the account has yet to hear of it: the line is the hike's.
			if (!local && walked(s.id)) continue;
			if (local?.pending && time(s.updatedAt) < time(local.updatedAt)) continue;
			if ((await keep(s, me, local)).pending) waiting = true;
		}
		since = res.data.next;
		await setMeta(key, since);
		if (!res.data.hasMore) break;
	}
	for (const r of get(ownRouteRecords)) {
		if (!r.deleted && r.owner === me && !hasPoints(r.id)) await downloadRouteFile(r);
	}
	stillSignedInAs(me);
	return waiting;
}
