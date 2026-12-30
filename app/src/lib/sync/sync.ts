import { derived, get, writable, type Readable } from 'svelte/store';
import type { components } from '$lib/api/schema';
import type { Hike } from '$lib/data/types';
import { api, session } from '$lib/account/session';
import { hikes, visibleHikes, applyServerHike, onLocalWrite, now } from '$lib/journal/store';
import { getMeta, setMeta } from '$lib/journal/db';
import { adoptRecordings, nextAdoption } from '$lib/library/adopt';
import { asSummary, cleanPlan, cleanReview } from '$lib/journal/convert';
import { summaryAfterHideEnds, trackOf } from '$lib/hike/summary-view';
import { flushOutbox, onOutboxWrite, OutboxOfflineError } from '$lib/reports/outbox';
import { applyServerTrack, loadTracks, onTrackWrite, trackRecords } from '$lib/tracks/store';
import { pullTracks, pushTracks } from '$lib/tracks/sync';
import { copyOf } from '$lib/tracks/walked';
import { repairFigures } from './figures';
import { pullNotes, pushNotes } from './notes';
import { applyServerPhoto, loadPhotos, onPhotoWrite, photoRecords } from '$lib/photos/store';
import { pullPhotos, pushPhotos } from '$lib/photos/sync';
import { mayUploadPhotos, photosWifiOnly } from '$lib/photos/settings';
import { applyServerVisit, loadVisits, onVisitWrite, visitRecords } from '$lib/visits/store';
import { pullVisits, pushVisits } from '$lib/visits/sync';
import { Offline, Stop, problemDetail as detailOr, request, stillSignedInAs } from './errors';

type ServerHike = components['schemas']['Hike'];
type HikeWrite = components['schemas']['HikeWrite'];
type Client = NonNullable<ReturnType<typeof api>>;

export type SyncStatus = 'off' | 'idle' | 'syncing' | 'offline' | 'error';
/**
 * pendingCount: hikes waiting to upload. errorCount: hikes the server refused (each carries
 * syncError). The track, photo and visit counts say the same of tracks, photos and ticked places.
 */
export interface SyncState {
	status: SyncStatus; pendingCount: number; errorCount: number;
	trackPendingCount: number; trackErrorCount: number;
	photoPendingCount: number; photoErrorCount: number;
	visitPendingCount: number; visitErrorCount: number; lastSyncedAt: string | null;
}

const DEBOUNCE_MS = 2000;
/** How long after a recording's wait for its hike is over the run that gives it one starts. */
const ADOPT_AFTER_MS = 1000;

/** How long a server that said nothing of `routeFirst` is left before it is sent again. */
const ROUTE_FIRST_AGAIN_MS = 60 * 60_000;
/** Not before then, unless an answer shows that the server knows of it. */
let routeFirstAgainAt = 0;

/** The engine's state belongs to the user it last ran for; another user starts from scratch. */
const engine = writable<{ user: string | null; status: Exclude<SyncStatus, 'off'>; lastSyncedAt: string | null }>({
	user: null, status: 'idle', lastSyncedAt: null
});

export const syncState: Readable<SyncState> = derived([engine, session, visibleHikes, trackRecords, photoRecords, visitRecords], ([$e, $s, $v, $t, $p, $visits]): SyncState => {
	const me = $s?.id ?? null;
	const ours = $e.user !== null && $e.user === me;
	const mine = $v.filter((h) => h.owner === null || h.owner === me);
	const myTracks = $t.filter((t) => !t.deleted && (t.owner === null || t.owner === me));
	const myPhotos = $p.filter((p) => !p.deleted && (p.owner === null || p.owner === me));
	// An untick still to send counts as waiting too.
	const myVisits = $visits.filter((x) => x.owner === null || x.owner === me);
	return {
		status: me === null || api() === null ? 'off' : ours ? $e.status : 'idle',
		pendingCount: mine.filter((h) => h.pending && !h.syncError).length,
		errorCount: mine.filter((h) => h.syncError).length,
		trackPendingCount: myTracks.filter((t) => t.pending && !t.syncError).length,
		trackErrorCount: myTracks.filter((t) => t.syncError).length,
		photoPendingCount: myPhotos.filter((p) => p.pending && !p.syncError).length,
		photoErrorCount: myPhotos.filter((p) => p.syncError).length,
		visitPendingCount: myVisits.filter((x) => x.pending && !x.syncError).length,
		visitErrorCount: myVisits.filter((x) => x.syncError).length,
		lastSyncedAt: ours ? $e.lastSyncedAt : null
	};
});

function setStatus(me: string, status: Exclude<SyncStatus, 'off'>): void {
	engine.update((e) => (e.user === me ? { ...e, status } : { user: me, status, lastSyncedAt: null }));
}

/**
 * The server body, field by field: owner, pending and syncError never leave the device.
 * Notes are never shared, whatever an old export says.
 */
function toWrite(h: Hike): HikeWrite {
	return {
		routeId: h.routeId, title: h.title, description: h.description, hideEnds: h.hideEnds, trackId: h.trackId,
		date: h.date, notes: h.notes, visibility: h.visibility, shareConfirmed: h.shareConfirmed === true,
		notesVisibility: 'PRIVATE', plan: h.plan ?? null, review: h.review ?? null, startedAt: h.startedAt,
		finishedAt: h.finishedAt, updatedAt: h.updatedAt, deleted: h.deleted,
		// Left out when there is none, or this phone does not know: the server keeps what it has.
		summary: h.summary as HikeWrite['summary'], routeFirst: h.routeFirst,
		// Only while the hiker's own choice to show the ends has not been answered.
		showEndsChosen: h.showEndsChosen
	};
}

/** Canonical ISO form, so instants stored locally all compare and sort the same way. */
const canonical = (iso: string) => new Date(iso).toISOString();

/**
 * `local` is this phone's copy. A live hike that comes without a summary (the server has none, or
 * is from before summaries) keeps the local one, and is not queued again for it; ends hidden
 * since it was made here are taken out of it. A choice to lead with the route that the server says
 * nothing of is kept, and marked to be sent again. Whether the ends are hidden is always as the server
 * says: it keeps them hidden when this phone sent an old copy that shows them.
 */
function fromServer(s: ServerHike, owner: string, local: Hike | undefined): Hike {
	const h: Hike = {
		id: s.id, routeId: s.routeId, title: s.title, description: s.description, hideEnds: s.hideEnds,
		trackId: s.trackId, date: s.date, notes: s.notes, visibility: s.visibility,
		notesVisibility: 'PRIVATE',
		startedAt: s.startedAt === null ? null : canonical(s.startedAt),
		finishedAt: s.finishedAt === null ? null : canonical(s.finishedAt),
		updatedAt: canonical(s.updatedAt), deleted: s.deleted, owner, pending: false
	};
	// A server from before this never says so: the hike then reads as its owner's alone, which there it is.
	if (s.shareConfirmed) h.shareConfirmed = true;
	// Only a server that keeps map pictures says these; without that they stay unknown.
	if (typeof s.routeFirst === 'boolean') h.routeFirst = s.routeFirst;
	else if (!s.deleted && local?.routeFirst !== undefined) {
		h.routeFirst = local.routeFirst;
		if (local.pending || local.routeFirstWaiting) h.routeFirstWaiting = true;
	}
	if (typeof s.mapPictureCurrent === 'boolean') h.mapPictureCurrent = s.mapPictureCurrent;
	// Jackson may write absent legs as null; the device never stores them so.
	if (s.plan) h.plan = cleanPlan(s.plan);
	if (s.review) h.review = cleanReview(s.review);
	let summary = s.deleted ? undefined : asSummary(s.summary);
	if (!summary && !s.deleted && local?.summary) {
		summary = h.hideEnds && !local.hideEnds ? summaryAfterHideEnds(h, local.summary, null)! : local.summary;
	}
	if (summary) h.summary = summary;
	// Sent for the very copy that came: it was refused.
	if (summary && local?.repairSent?.of === copyOf(h.updatedAt, summary.actual.terrain)) h.repairSent = local.repairSent;
	return h;
}

/**
 * Keeps the server's copy of a hike. Ends hidden here are never lost to a newer copy that shows them, made on a
 * phone that had not heard: they are hidden on that copy, as a new change. True when that now waits to be sent.
 */
async function keepServerHike(s: ServerHike, owner: string, local: Hike | undefined): Promise<boolean> {
	const h = fromServer(s, owner, local);
	if (!local?.hideEndsChosen || h.hideEnds || h.deleted) {
		await applyServerHike(h);
		return false;
	}
	// Later than the copy it changes, even by a clock that is behind.
	const updatedAt = new Date(Math.max(Date.parse(now()), Date.parse(h.updatedAt) + 1)).toISOString();
	const hidden: Hike = { ...h, hideEnds: true, hideEndsChosen: true, updatedAt, pending: true };
	if (h.summary) {
		// Without the track to measure, everything that could show the ends goes.
		await loadTracks().catch(() => {});
		hidden.summary = summaryAfterHideEnds(hidden, h.summary, trackOf(hidden, get(trackRecords))) ?? h.summary;
	}
	// Changed here meanwhile: that change is newer, waits to be sent, and has the choice with it.
	if (get(hikes).get(h.id) !== local) return true;
	await applyServerHike(hidden);
	return true;
}

const problemDetail = (error: unknown) => detailOr(error, "The server didn't accept this hike.");

/** Instants compare as times: the server may drop zero millis ("…:00Z" vs "…:00.000Z"). */
const time = (iso: string) => Date.parse(iso);

/** Learns from an answer whether the server knows of `routeFirst`; `sent` is the hike it answers, for a push. */
function heardOfRouteFirst(s: ServerHike, sent?: Hike): void {
	if (typeof s.routeFirst === 'boolean') routeFirstAgainAt = 0;
	else if (sent?.routeFirst !== undefined && !s.deleted) routeFirstAgainAt = Date.now() + ROUTE_FIRST_AGAIN_MS;
}

async function push(client: Client, me: string): Promise<void> {
	const queue = [...get(hikes).values()].filter((h) =>
		(h.pending || (h.routeFirstWaiting && !h.deleted && !h.syncError)) && (h.owner === null || h.owner === me));
	const again = new Set<string>();
	for (const sent of queue) {
		// Here only for its routeFirst. The first one that gets no answer about it speaks for the rest.
		if (!sent.pending && Date.now() < routeFirstAgainAt) continue;
		const res = await request(() =>
			client.PUT('/api/v1/hikes/{id}', { params: { path: { id: sent.id } }, body: toWrite(sent) })
		);
		const current = get(hikes).get(sent.id);
		const status = res.response.status;
		if (res.data) {
			heardOfRouteFirst(res.data, sent);
			// The server now holds this hike under `me`. Record that even if the user signed out
			// meanwhile, or it would stay unowned and show up for the next person on this phone.
			if (current === sent) {
				// Its hidden ends were put on a newer copy: sent once more now, or with the next sync.
				if ((await keepServerHike(res.data, me, current)) && !again.has(sent.id)) {
					again.add(sent.id);
					queue.push(get(hikes).get(sent.id)!);
				}
			}
			// Edited while in flight: the server's answer is already stale. Claim it and keep it queued.
			else if (current) await applyServerHike({ ...current, owner: me });
			stillSignedInAs(me);
			continue;
		}
		stillSignedInAs(me);
		if (status === 400 || status === 409) {
			// Keep the data; the next edit, sign-in or app start re-queues it.
			if (current === sent) await applyServerHike({ ...current, pending: false, syncError: problemDetail(res.error) });
		} else {
			// 401: the session has already decided. Anything else: try again on the next trigger.
			throw new Error(`PUT ${status}`);
		}
	}
}

/** True when a hike it brought was changed here, and waits to be sent. */
async function pull(client: Client, me: string): Promise<boolean> {
	const key = `syncCursor:${me}`;
	let since = (await getMeta<number>(key)) ?? 0;
	let waiting = false;
	for (;;) {
		const res = await request(() => client.GET('/api/v1/hikes', { params: { query: { since } } }));
		stillSignedInAs(me);
		if (!res.data) throw new Error(`GET ${res.response.status}`);
		for (const s of res.data.hikes) {
			heardOfRouteFirst(s);
			const local = get(hikes).get(s.id);
			if (!local || !local.pending || time(s.updatedAt) >= time(local.updatedAt)) {
				if (await keepServerHike(s, me, local)) waiting = true;
			}
		}
		since = res.data.next;
		await setMeta(key, since);
		if (!res.data.hasMore) return waiting;
	}
}

async function runOnce(): Promise<void> {
	const me = get(session)?.id ?? null;
	const client = api();
	if (me === null || client === null) return;
	if (typeof navigator !== 'undefined' && navigator.onLine === false) {
		setStatus(me, 'offline');
		return;
	}
	setStatus(me, 'syncing');
	try {
		// Tracks first: a hike may name one (the server takes a hike whose track is still on its way).
		await requeued;
		// A failure in the tracks never holds back the hikes and reports: only no signal or a
		// sign-out ends the run here; anything else shows as an error once the rest has run.
		let tracksFailed = false;
		try {
			await pushTracks(client, me);
		} catch (e) {
			if (e instanceof Offline || e instanceof Stop) throw e;
			tracksFailed = true;
		}
		stillSignedInAs(me);
		await push(client, me);
		// After the hikes and before the photos: a photo on a place ticked by hand waits for its tick
		// on the server. A failure here never holds back the photos or the rest.
		let visitsFailed = false;
		const visitPhase = async (fn: () => Promise<void>) => {
			try {
				await fn();
			} catch (e) {
				if (e instanceof Offline || e instanceof Stop) throw e;
				visitsFailed = true;
			}
		};
		await visitPhase(() => pushVisits(client, me));
		stillSignedInAs(me);
		// After the hikes: a photo waits for its hike on the server. A failure here, as in the
		// tracks, never holds back the rest.
		let photosFailed = false;
		const photoPhase = async (fn: () => Promise<void>) => {
			try {
				await fn();
			} catch (e) {
				if (e instanceof Offline || e instanceof Stop) throw e;
				photosFailed = true;
			}
		};
		await photoPhase(() => pushPhotos(client, me, { mayUpload: () => mayUploadPhotos() }));
		stillSignedInAs(me);
		// After the hikes: a report may name a hike the server must already hold.
		await flushOutbox(client, me);
		stillSignedInAs(me);
		if (await pull(client, me)) await push(client, me);
		await pullTracks(client, me);
		stillSignedInAs(me);
		// Only now, with the account's hikes and tracks both here, is a recording without a hike known to
		// have none. A hike made is a local write like any other: the next run, which it starts, sends it.
		// A failure here, as in the tracks, never holds back the rest.
		let adoptionFailed = false;
		try {
			await adoptRecordings();
		} catch (e) {
			if (e instanceof Offline || e instanceof Stop) throw e;
			adoptionFailed = true;
		}
		stillSignedInAs(me);
		// After the hikes (a hike's tick shows only with its hike) and before the photos (a visit's photo needs its visit).
		await visitPhase(() => pullVisits(client, me));
		await photoPhase(() => pullPhotos(client, me));
		// Route notes last: private planning notes, never in the way of the hikes and reports.
		await pushNotes(client, me);
		await pullNotes(client, me);
		if (tracksFailed || visitsFailed || photosFailed) {
			setStatus(me, 'error');
			return;
		}
		// Only now is what is here what the account has: figures an older build got wrong are put right on both.
		if (await repairFigures(me)) {
			await pushTracks(client, me);
			stillSignedInAs(me);
			await push(client, me);
		}
		if (adoptionFailed) {
			setStatus(me, 'error');
			return;
		}
		engine.set({ user: me, status: 'idle', lastSyncedAt: now() });
	} catch (e) {
		if (e instanceof Offline || e instanceof OutboxOfflineError) setStatus(me, 'offline');
		else if (e instanceof Stop) setStatus(me, 'idle'); // signed out or switched user; that change triggers its own run
		else setStatus(me, 'error');
	}
}

/**
 * Gives every hike, track, photo and ticked place the server refused one more try, so a fix on the server heals it
 * without an edit. Its syncError stays until the server answers again. The hikes' store updates
 * before this returns (only the disk write is awaited); the tracks are written when it resolves.
 */
export function requeueRefused(me: string): Promise<void> {
	const refused = [...get(hikes).values()].filter(
		(h) => h.syncError && !h.pending && (h.owner === null || h.owner === me)
	);
	const hikesDone = Promise.all(refused.map((h) => applyServerHike({ ...h, pending: true })));
	// At app start the tracks may not be read yet.
	const tracksDone = loadTracks().then(() => Promise.all(get(trackRecords)
		.filter((t) => t.syncError && !t.pending && (t.owner === null || t.owner === me))
		.map((t) => applyServerTrack(t.id, (c) => (c?.syncError && !c.pending ? { ...c, pending: true } : undefined)))));
	const photosDone = loadPhotos().then(() => Promise.all(get(photoRecords)
		.filter((p) => p.syncError && !p.pending && (p.owner === null || p.owner === me))
		.map((p) => applyServerPhoto(p.id, (c) => (c?.syncError && !c.pending ? { ...c, pending: true } : undefined)))));
	const visitsDone = loadVisits().then(() => Promise.all(get(visitRecords)
		.filter((x) => x.syncError && !x.pending && (x.owner === null || x.owner === me))
		.map((x) => applyServerVisit(x.id, (c) => (c?.syncError && !c.pending ? { ...c, pending: true } : undefined)))));
	return Promise.all([hikesDone, tracksDone, photosDone, visitsDone]).then(() => undefined);
}

/** The latest sign-in's requeue: a run sends tracks only once it has landed. */
let requeued: Promise<void> = Promise.resolve();
let running: Promise<void> | null = null;
let followUp: Promise<void> | null = null;

/** Single-flight: a call during a run schedules exactly one more run after it. */
export function syncNow(): Promise<void> {
	if (!running) {
		running = runOnce().finally(() => { running = null; });
		return running;
	}
	followUp ??= running.then(() => {
		followUp = null;
		return syncNow();
	});
	return followUp;
}

/** Wires the event triggers (no polling) and returns a teardown. */
export function startSync(): () => void {
	const trigger = () => { void syncNow(); };
	let timer: ReturnType<typeof setTimeout> | null = null;
	let user: string | null = null;

	// A recording left to wait for its hike is given one by a run once the wait is over. Signed out there are no runs.
	let adoptTimer: ReturnType<typeof setTimeout> | null = null;
	const planAdoption = () => {
		if (adoptTimer) clearTimeout(adoptTimer);
		adoptTimer = null;
		const at = get(nextAdoption);
		if (user === null || at === null) return;
		adoptTimer = setTimeout(() => { adoptTimer = null; trigger(); }, Math.max(0, at - Date.now()) + ADOPT_AFTER_MS);
	};

	const offSession = session.subscribe((s) => {
		const id = s?.id ?? null;
		// Sign-in, or the session restored at app start: retry refused hikes once, then sync.
		if (id !== null && id !== user) {
			// A failed disk write rolls back; the retry waits for next time. The run waits for the
			// refused tracks to be queued again (the hikes already are when this returns).
			requeued = requeueRefused(id).catch(() => undefined);
			trigger();
		}
		const changed = id !== user;
		user = id;
		if (changed) planAdoption();
	});
	const offAdoption = nextAdoption.subscribe(planAdoption);
	const debounced = () => {
		if (timer) clearTimeout(timer);
		timer = setTimeout(() => { timer = null; trigger(); }, DEBOUNCE_MS);
	};
	const offWrite = onLocalWrite(debounced);
	const offTrackWrite = onTrackWrite(debounced);
	const offPhotoWrite = onPhotoWrite(debounced);
	const offVisitWrite = onVisitWrite(debounced);
	// Wi-Fi only turned off: the photos it held back may go now.
	let wifiOnly = get(photosWifiOnly);
	const offWifiOnly = photosWifiOnly.subscribe((on) => {
		if (wifiOnly && !on) trigger();
		wifiOnly = on;
	});
	// A report or answer is one deliberate act, not typing: send it at once.
	const offOutbox = onOutboxWrite(trigger);
	const onVisible = () => { if (document.visibilityState === 'visible') trigger(); };
	window.addEventListener('online', trigger);
	document.addEventListener('visibilitychange', onVisible);

	return () => {
		offSession();
		offAdoption();
		offWrite();
		offTrackWrite();
		offPhotoWrite();
		offVisitWrite();
		offWifiOnly();
		offOutbox();
		if (timer) clearTimeout(timer);
		if (adoptTimer) clearTimeout(adoptTimer);
		window.removeEventListener('online', trigger);
		document.removeEventListener('visibilitychange', onVisible);
	};
}
