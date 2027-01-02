import { derived, get, writable, type Readable } from 'svelte/store';
import type { components } from '$lib/api/schema';
import type { Hike, HikeLine, LinePart } from '$lib/data/types';
import { api, session } from '$lib/account/session';
import { hikes, visibleHikes, applyServerHike, HIKES_UNREADABLE, journalUnreadable, mayBeJoined, onLocalWrite, now, syncProblem, visibilityOf } from '$lib/journal/store';
import { getMeta, setMeta } from '$lib/journal/db';
import { keptSummary, measuredSummary, sameFigures, withSummary } from '$lib/library/figures';
import { beforeGone, carryOver, hasLeft, hasOwnRecording, heldUnanswered, joinedHere, joinSplitHikes, lookAgain, narrower, takeApartUnsent } from '$lib/library/join';
import { pointsHere } from '$lib/library/points';
import { applyAccountHike, applyRoute, loadRoutes, onRouteWrite, ownRouteRecords } from '$lib/library/routes';
import { pullRoutes, pushRoutes } from '$lib/library/routes-sync';
import { asSummary, cleanPlan, cleanReview } from '$lib/journal/convert';
import { summaryAfterHideEnds, summaryNow, trackOf } from '$lib/hike/summary-view';
import { keptSide, partFields, pinAgain } from '$lib/hike/move-part';
import { flushOutbox, onOutboxWrite, OutboxOfflineError } from '$lib/reports/outbox';
import { measure } from '$lib/tracks/measure';
import { cutTo, samePart } from '$lib/tracks/part';
import { simplify } from '$lib/tracks/simplify';
import { applyLine, linesOf, loadTracks, trackRecords } from '$lib/tracks/store';
import { copyOf } from '$lib/tracks/walked';
import { repairFigures } from './figures';
import { backedOff, downloadLine, fetchLine, LINE_TAKEN, NOTHING_IN_BOTH, uploadLine } from './hike-line';
import { dropLoosePoints, knownLine, loosen } from './loose-points';
import { pullNotes, pushNotes } from './notes';
import { applyServerPhoto, loadPhotos, onPhotoWrite, photoRecords } from '$lib/photos/store';
import { isPremium } from '$lib/premium/entitlement';
import { pullPhotos, pushPhotos } from '$lib/photos/sync';
import { mayUploadPhotos, photosWifiOnly } from '$lib/photos/settings';
import { applyServerVisit, loadVisits, onVisitWrite, visitRecords } from '$lib/visits/store';
import { pullVisits, pushVisits } from '$lib/visits/sync';
import { Offline, OUTDATED, Outdated, Stop, problemDetail as detailOr, request, stillSignedInAs } from './errors';

/** Its `part` is the marks of its line, which stay when the line goes: the start, the finish and the figures are still of that part. */
type ServerHike = components['schemas']['Hike'];
type HikeWrite = components['schemas']['HikeWrite'];
type Client = NonNullable<ReturnType<typeof api>>;

export type SyncStatus = 'off' | 'idle' | 'syncing' | 'offline' | 'error';
/**
 * pendingCount: hikes waiting to upload, or whose line's file is, or whose line is held back (HikeLine.held). errorCount: hikes the server refused, or whose line
 * it did (each says why: syncProblem). The route, photo and visit counts say the same of routes to follow, photos and ticked places.
 */
export interface SyncState {
	status: SyncStatus; pendingCount: number; errorCount: number;
	routePendingCount: number; routeErrorCount: number;
	photoPendingCount: number; photoErrorCount: number;
	visitPendingCount: number; visitErrorCount: number; lastSyncedAt: string | null;
	/** What the hiker must be told of the last run, in place of the counts; null when nothing. */
	message: string | null;
}

const DEBOUNCE_MS = 2000;

/** The engine's state belongs to the user it last ran for; another user starts from scratch. */
const engine = writable<{ user: string | null; status: Exclude<SyncStatus, 'off'>; lastSyncedAt: string | null; message: string | null }>({
	user: null, status: 'idle', lastSyncedAt: null, message: null
});

export const syncState: Readable<SyncState> = derived([engine, session, visibleHikes, ownRouteRecords, photoRecords, visitRecords, pointsHere], ([$e, $s, $v, $r, $p, $visits, $points]): SyncState => {
	const me = $s?.id ?? null;
	const ours = $e.user !== null && $e.user === me;
	const mine = $v.filter((h) => h.owner === null || h.owner === me);
	const myRoutes = $r.filter((t) => !t.deleted && (t.owner === null || t.owner === me));
	const myPhotos = $p.filter((p) => !p.deleted && (p.owner === null || p.owner === me));
	// An untick still to send counts as waiting too.
	const myVisits = $visits.filter((x) => x.owner === null || x.owner === me);
	return {
		status: me === null || api() === null ? 'off' : ours ? $e.status : 'idle',
		pendingCount: mine.filter((h) => !syncProblem(h) && (h.pending || h.line?.held === 'shared' || (h.line && !h.line.uploaded && $points.has(h.line.fileId)))).length,
		errorCount: mine.filter((h) => syncProblem(h)).length,
		routePendingCount: myRoutes.filter((t) => t.pending && !t.syncError).length,
		routeErrorCount: myRoutes.filter((t) => t.syncError).length,
		photoPendingCount: myPhotos.filter((p) => p.pending && !p.syncError).length,
		photoErrorCount: myPhotos.filter((p) => p.syncError).length,
		visitPendingCount: myVisits.filter((x) => x.pending && !x.syncError).length,
		visitErrorCount: myVisits.filter((x) => x.syncError).length,
		lastSyncedAt: ours ? $e.lastSyncedAt : null,
		message: ours ? $e.message : null
	};
});

/** What the last run said stays while the next one runs. */
function setStatus(me: string, status: Exclude<SyncStatus, 'off'>, message: string | null = null): void {
	engine.update((e) => {
		if (e.user !== me) return { user: me, status, lastSyncedAt: null, message };
		return { ...e, status, message: status === 'syncing' ? e.message : message };
	});
}

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
const whole = (n: number | null) => (n === null ? null : Math.round(n));

/** The hike's line as it is shown, which is its part, though the hike may not be written yet; null without its points here. */
const shownLine = (h: Hike) => trackOf(h, linesOf([h], [], get(pointsHere)));

/** The times and box of this part of a line's points; null where they are not here, or under two are in it. */
function partHere(fileId: string, part: LinePart): Pick<HikeLine, 'startedAt' | 'endedAt' | 'bbox'> | null {
	const points = get(pointsHere).get(fileId);
	const segments = points ? cutTo({ segments: points.segments }, part).segments : [];
	if (segments.reduce((n, s) => n + s.length, 0) < 2) return null;
	const { startedAt, endedAt, bbox } = measure({ segments });
	return { startedAt, endedAt, bbox };
}

/**
 * The line as the account takes it; undefined for one that is not to be sent now, and what the account has stays. Others
 * see what is sent here: of a hike with a part it is that part, its times and box read from the very points sent.
 */
function lineToWrite(h: Hike): HikeWrite['line'] | undefined {
	const points = h.line && get(pointsHere).get(h.line.fileId);
	// Without its points here there is nothing to say of it.
	if (!h.line || !points) return undefined;
	const { fileId, source, uploaded, refused, part, partWaiting } = h.line;
	// Before its file is there it is sent only by a hike that has nothing else to say what it is, as it would be refused,
	// and with marks the account has not heard of: it may have the line, and the file is only to go up again.
	const nameless = h.routeId === null && !h.title.trim();
	if (!uploaded && ((!nameless && !partWaiting) || refused === LINE_TAKEN)) return undefined;
	// Nothing of it may be shown as things are (takeLeftParts).
	if (refused === NOTHING_IN_BOTH) return undefined;
	// Nor to those it was shared with elsewhere, before the hiker shares it again here (sharedSince).
	if (h.line.held === 'shared') return undefined;
	const { startedAt, endedAt, bbox } = part ? (partHere(fileId, part) ?? { startedAt: null, endedAt: null, bbox: [] }) : h.line;
	const line = simplify(cutTo({ segments: points.segments }, part).segments);
	return {
		fileId, source: source === 'recorded' ? 'RECORDED' : 'IMPORTED', startedAt: iso(startedAt), endedAt: iso(endedAt),
		bbox: bbox.length && bbox.every(Number.isFinite) ? [...bbox] : null, line: line.length ? line : null,
		part: part && { from: iso(part.from), to: iso(part.to), movedAt: new Date(part.movedAt).toISOString() }
	};
}

/** What is sent of the summary: one of another part than the hike is now is made one of this part (summaryNow). */
const summaryToWrite = (h: Hike): Hike['summary'] =>
	!h.summary || samePart(h.summary.part, h.line?.part) ? h.summary : keptSummary(summaryNow(h, shownLine(h))!);

/**
 * The server body, field by field: owner, pending, syncError and whether the line is drawn here never leave the
 * device. Notes are never shared, whatever an old export says.
 */
export function toWrite(h: Hike): HikeWrite {
	const line = h.deleted ? undefined : lineToWrite(h);
	// What is measured on a line that is held back waits with it.
	const held = h.line?.held === 'shared';
	return {
		routeId: h.routeId, title: h.title, description: h.description, hideEnds: h.hideEnds,
		date: h.date, notes: h.notes, visibility: h.visibility, shareConfirmed: h.shareConfirmed === true,
		notesVisibility: 'PRIVATE', plan: h.plan ?? null, review: h.review ?? null, startedAt: h.startedAt,
		finishedAt: h.finishedAt, updatedAt: h.updatedAt, deleted: h.deleted,
		// Left out when there is none, or this phone does not know: the server keeps what it has.
		summary: (held ? undefined : summaryToWrite(h)) as HikeWrite['summary'], routeFirst: h.routeFirst,
		// Only while the hiker's own choice to show the ends has not been answered.
		showEndsChosen: h.showEndsChosen,
		// 0: from the map, and not known which.
		...(held ? { distanceM: null, ascentM: null, movingS: null, figuresMark: null }
			: { distanceM: h.distanceM, ascentM: whole(h.ascentM), movingS: whole(h.movingS), figuresMark: h.measuredOn ?? (h.line?.heightsFrom === 'map' ? 0 : null) }),
		// Worked out from what this phone has known, as a hike that is deleted has no line by now: the account then deletes no
		// recording, and shares no line, that the hiker has not seen here. A join's deletion is of a hike that gave its line
		// up: should it have one again by the time this arrives, its recording is not to go with it.
		...((h.goneByJoin !== undefined || (!h.line && !h.lineKnown && !h.lineRemoved)) && { knowsNoLine: true }),
		line, ...(h.lineRemoved && !line && { lineRemoved: true, removedFileId: h.removedFile })
	};
}

/** Canonical ISO form, so instants stored locally all compare and sort the same way. */
const canonical = (iso: string) => new Date(iso).toISOString();

/** Its points are here and their file has yet to go up, or to be shown by the account as this hike's. */
const oursAlone = (l: HikeLine): boolean => (!l.uploaded || l.untaken === true) && get(pointsHere).has(l.fileId);

/** Whom a hike is shown to, the fewest first. */
const WIDTH: Hike['visibility'][] = ['PRIVATE', 'FRIENDS', 'PUBLIC'];
const wider = (a: Hike['visibility'], b: Hike['visibility']): boolean => WIDTH.indexOf(a) > WIDTH.indexOf(b);

/**
 * The account answers that the hike has no line, and is shown to more people than it is here: it was shared on another phone,
 * by the hiker who saw no line there. The one here, which the account has not had, is then not sent: this phone takes over
 * who the hike is shared with, and its next write would no longer be the older one that the account gives no line.
 */
const sharedSince = (s: ServerHike, own: Hike | undefined): boolean =>
	!!own?.line && (!own.line.uploaded || own.line.untaken === true) && !s.line && !s.deleted
	&& (wider(s.visibility, own.visibility) || wider(visibilityOf(s), visibilityOf(own)));

/** The marks the account has; undefined where it has none. */
function partFrom(s: ServerHike): LinePart | undefined {
	const part = s.line?.part ?? s.part;
	return part ? { from: part.from == null ? null : time(part.from), to: part.to == null ? null : time(part.to), movedAt: time(part.movedAt) } : undefined;
}

/**
 * Whether the marks of this line stand against those the account has: moved here later, and not heard of there. Where both
 * have the same ends the account's are taken, with its time of moving: that is how one from a fast clock settles.
 */
const marksStand = (own: HikeLine, said: LinePart | undefined): boolean =>
	own.partWaiting === true && own.part !== undefined && own.part.movedAt > (said?.movedAt ?? -Infinity) && !samePart(own.part, said);

/** A line that only this phone has, where the account has marks for the hike and no line: it takes a line only with those, or later ones. */
function withMarks(own: HikeLine, said: LinePart | undefined): HikeLine {
	if (!said || marksStand(own, said)) return own;
	const { partWaiting: _w, ...line } = own;
	if (samePart(own.part, said)) return { ...line, part: said };
	// Without its points nothing says whose the marks are: they are judged once those are here, and it cannot be sent before.
	if (!get(pointsHere).has(own.fileId)) return own;
	const of = partHere(own.fileId, said);
	if (of) return { ...line, ...of, part: said };
	// With nothing of it between them they are another recording's. This line is then as it is here, and says so later than
	// they do, or the account would never take it.
	const { from, to } = own.part ?? { from: null, to: null };
	return { ...own, part: { from, to, movedAt: Math.max(Date.parse(now()), said.movedAt + 1) }, partWaiting: true };
}

/** The line of a live hike once the account has answered with `s`; null where it is gone. */
function lineFromServer(s: ServerHike, local: Hike | undefined): HikeLine | null {
	const own = local?.line ?? null;
	const theirs = s.line;
	const said = partFrom(s);
	// Taken away on another phone, unless ours is one that the account has not had.
	if (!theirs) return own && (oursAlone(own) || !own.uploaded) ? withMarks(own, said) : null;
	// Another in its place: one that only this phone has is never lost to it.
	if (own && own.fileId !== theirs.fileId && oursAlone(own)) return own;
	const here = get(pointsHere).has(theirs.fileId);
	const same = own?.fileId === theirs.fileId ? own : undefined;
	// Points that came here with another record of this walk.
	const drawn = same ?? (here ? knownLine(theirs.fileId) : undefined);
	// Changed here since the account had them: they go up again. Not so where all that changed is the map's
	// heights, and the account's figures are better.
	const outdone = same?.heightsFrom === 'map' && (s.figuresMark ?? 0) > (local?.measuredOn ?? 0);
	const waits = same && here && !same.uploaded && !outdone;
	const line: HikeLine = {
		fileId: theirs.fileId, source: theirs.source === 'RECORDED' ? 'recorded' : 'imported',
		startedAt: theirs.startedAt == null ? null : time(theirs.startedAt), endedAt: theirs.endedAt == null ? null : time(theirs.endedAt),
		bbox: theirs.bbox?.length === 4 ? (theirs.bbox as HikeLine['bbox']) : ((samePart(same?.part, said) ? same?.bbox : undefined) ?? [Infinity, Infinity, -Infinity, -Infinity]),
		uploaded: !waits
	};
	if (said) line.part = said;
	if (same && marksStand(same, said)) {
		const { startedAt, endedAt, bbox, part, partKept } = same;
		Object.assign(line, { startedAt, endedAt, bbox, part, partWaiting: true }, partKept && { partKept });
	}
	if (drawn?.heightsFrom) line.heightsFrom = drawn.heightsFrom;
	if (drawn?.terrain !== undefined) line.terrain = drawn.terrain;
	// An imported line's figures are from the map only where its points had no heights of their own.
	if (s.figuresMark != null && (s.figuresMark === 0 || s.figuresMark >= 100) && line.source === 'imported') line.heightsFrom = 'map';
	if (!here) line.needsFile = true;
	if (waits) {
		const { nextTryAt, attempts, refused, held } = same;
		Object.assign(line, nextTryAt === undefined ? {} : { nextTryAt }, attempts === undefined ? {} : { attempts }, refused === undefined ? {} : { refused }, held === undefined || held === 'shared' ? {} : { held });
	}
	return line;
}

/**
 * The account's copy as this phone keeps it; `local` is this phone's. A live hike that comes without a summary keeps
 * the local one, and is not queued again for it; ends hidden since it was made here are taken out of it. Whether
 * the ends are hidden is always as the server says: it keeps them hidden when this phone sent an old copy that
 * shows them. Its line keeps the points here (lineFromServer), and its figures are this phone's, if they are of the same
 * part of the same line, unless the account's were measured better. Marks moved here later stay, with all that is of
 * their part. `pending` where this phone has something that the account has not. `joined`: to its recording here, which the
 * account has not answered for; where it is shared by now that is taken apart (library/join.ts), and no line is held back.
 */
export function fromServer(s: ServerHike, local: Hike | undefined, me: string, joined = false): Hike {
	const h: Hike = {
		id: s.id, routeId: s.routeId, title: s.title, description: s.description, hideEnds: s.hideEnds,
		date: s.date, notes: s.notes, visibility: s.visibility,
		notesVisibility: 'PRIVATE',
		startedAt: s.startedAt === null ? null : canonical(s.startedAt),
		finishedAt: s.finishedAt === null ? null : canonical(s.finishedAt),
		updatedAt: canonical(s.updatedAt), deleted: s.deleted, owner: me, pending: false,
		line: null, distanceM: null, ascentM: null, movingS: null, visible: false, routeFirst: s.routeFirst, mapPictureCurrent: s.mapPictureCurrent
	};
	// Without it the hike reads as its owner's alone, which there it is.
	if (s.shareConfirmed) h.shareConfirmed = true;
	// Jackson may write absent legs as null; the device never stores them so.
	if (s.plan) h.plan = cleanPlan(s.plan);
	if (s.review) h.review = cleanReview(s.review);
	if (s.deleted) {
		// Deleted on a phone that had joined it to the hiker's own hike, which has its recording: marks set here, that the
		// other phone may not have heard of, are still to narrow that hike (library/join.ts).
		const part = local?.line?.fileId === s.id ? local.line.part : undefined;
		const left = part ? { ...part, fileId: s.id } : local?.leftPart;
		if (left) h.leftPart = left;
		// What was written in it here, and is on no account: for that hike too (carryOver). Where nothing of it waited to be
		// sent the account had it all, and it is deleted there on purpose: only a photo may be still to go.
		if (local?.deleted) {
			if (local.left) h.left = local.left;
		} else if (local && mayBeJoined(local)) {
			const { title, notes, description, review, routeId, date, startedAt, finishedAt } = local;
			const unsaid = local.pending || local.syncError !== undefined;
			h.left = { title, ...(unsaid ? { notes, description, ...(review && { review }) } : { notes: '', description: '', named: true }), routeId, date, startedAt, finishedAt };
		}
		return h;
	}

	const own = local && !local.deleted ? local : undefined;
	const removing = own?.lineRemoved === true && !own.line && s.line !== null && (own.removedFile ?? s.line.fileId) === s.line.fileId;
	h.line = removing ? null : lineFromServer(s, own);
	// The hiker's alone again: there is nobody to hold it back from, and it goes as the line of any such hike.
	if (h.line?.held === 'shared' && s.visibility === 'PRIVATE') {
		const { held: _h, nextTryAt: _n, attempts: _a, ...line } = h.line;
		h.line = line;
	}
	const sameLine = (h.line?.fileId ?? null) === (own?.line?.fileId ?? null);
	// Said to the hiker until they have read it, or its line is held back no more; and waiting to be deleted until it has a line again.
	if (own?.notTaken && (own.notTaken !== 'line' || h.line?.held === 'shared')) h.notTaken = own.notTaken;
	if (h.line && h.line.held !== 'shared' && !joined && sharedSince(s, own)) {
		h.line = { ...h.line, held: 'shared' };
		h.notTaken = 'line';
	}
	if (own?.joinedTo && !h.line) h.joinedTo = own.joinedTo;
	if (h.line) h.visible = sameLine ? own!.visible : (knownLine(h.line.fileId)?.visible ?? true);
	// Not heard of there yet: the line goes with the next push.
	if (removing) Object.assign(h, { lineRemoved: true, removedFile: own.removedFile, pending: true });
	// Not one that is held back here: there is nothing to send of it.
	if (h.line?.untaken && h.line.refused !== NOTHING_IN_BOTH && h.line.held !== 'shared') h.pending = true;
	// The marks here stand, or the account has no such line: its times and figures are of more, or less, than the hike is.
	const stands = h.line !== null && sameLine && !samePart(h.line.part, partFrom(s));
	if (stands) {
		Object.assign(h, { startedAt: own!.startedAt, finishedAt: own!.finishedAt });
		// A line the account has not got waits with its file.
		if (s.line?.fileId === h.line!.fileId) h.pending = true;
	}

	// The account took no line of this hike, and with it no time (one refused because its file was trimmed brings none
	// of its times): where it says none, the hike keeps here what it had, as it does its line and its figures.
	if (h.line !== null && sameLine && s.line === null) {
		h.startedAt ??= own!.startedAt;
		h.finishedAt ??= own!.finishedAt;
	}

	const theirs = { distanceM: s.distanceM ?? null, ascentM: s.ascentM ?? null, movingS: s.movingS ?? null, measuredOn: s.figuresMark ?? undefined };
	const none = theirs.distanceM === null && theirs.ascentM === null && theirs.movingS === null;
	const [mine, given] = [own?.measuredOn ?? -1, s.figuresMark ?? -1];
	const has = own !== undefined && (own.distanceM !== null || own.ascentM !== null || own.movingS !== null);
	const samePiece = sameLine && samePart(own?.line?.part, h.line?.part);
	const keeps = stands || (has && (h.line === null ? none : samePiece && (none || given <= mine)));
	const figures = keeps && own ? { distanceM: own.distanceM, ascentM: own.ascentM, movingS: own.movingS, measuredOn: own.measuredOn } : theirs;
	h.distanceM = figures.distanceM;
	h.ascentM = figures.ascentM;
	h.movingS = figures.movingS;
	// Measured on a line that is gone, they are measured on nothing.
	if (figures.measuredOn !== undefined && h.line) h.measuredOn = figures.measuredOn;

	const better = keeps && !stands && h.line !== null && mine > given;
	if (better && own) {
		const [of, to] = [copyOf(h.updatedAt, s.figuresMark ?? undefined), mine];
		// Sent for the very copy that came: it was refused.
		if (own.repairSent?.of === of && own.repairSent.to === to) h.repairSent = own.repairSent;
		else if (!sameFigures(figures, theirs)) Object.assign(h, { pending: true, repairSent: { of, to } });
	}

	const summary = asSummary(s.summary);
	const kept = own && measuredSummary(own);
	if (summary) {
		h.summary = keptSummary(summary);
		// Its pace and profile are of the line its figures are of, where both are of the same part.
		if (better && own?.summary && own.hideEnds === h.hideEnds && samePart(own.summary.part, h.summary.part)) {
			const { pace, profile, actual } = own.summary;
			h.summary = { ...h.summary, pace, profile, actual };
		}
	} else if (kept) h.summary = keptSummary(h.hideEnds && !own.hideEnds ? summaryAfterHideEnds(h, kept, null)! : kept);
	const ofThisPart = (x: Hike | undefined) => samePart(x?.summary?.part, h.line?.part);
	// Made here when the marks were moved, where the account's is still from before.
	if (h.line && own?.summary && own.hideEnds === h.hideEnds && ofThisPart(own) && !ofThisPart(h)) h.summary = own.summary;
	// The account has the marks from here, and a summary from before them: it takes none from a write older than its copy.
	// Only while the marks are news, so it is sent once.
	if (summary && own?.line?.partWaiting && h.line && !h.line.partWaiting && s.line?.fileId === h.line.fileId && !samePart(summary.part, h.line.part)) h.pending = true;
	// With no line to say which part the hike is, a summary of more would be drawn as it is.
	const marks = h.line ? undefined : partFrom(s);
	// The account does not say which file they are of: that of the line it had here, or the one made with it. The last
	// of these assumes that a hike this phone never had with a line lost the recording made with it, whose id is its own. That
	// holds while only such a hike can lose a line and keep its marks: by giving it up to another, as no screen removes a
	// line. A hike that took another recording and lost that on another phone would have its marks named for the wrong file.
	// They are used only beside a line of the very file they name (takeLeftParts, library/join.ts).
	if (marks) h.leftPart = { ...marks, fileId: own?.line?.fileId ?? own?.removedFile ?? own?.leftPart?.fileId ?? s.id };
	if (marks && h.summary && !samePart(h.summary.part, marks)) {
		h.summary = keptSummary(summaryNow({ ...h, line: { fileId: '', source: 'recorded', startedAt: marks.from, endedAt: marks.to, bbox: [0, 0, 0, 0], uploaded: true, part: marks } }, null)!);
	}
	// Other ends set at the very moment that those waiting here were: the account keeps the ones it heard of first, whichever
	// are wider. So too later ones, where the account has not had this line from here: they may be another phone's of before
	// that were said later by a run (takeLeftParts), and not by the hiker. What was cut off on either phone stays off: the
	// narrower of the two on each side, said later than both.
	const [waiting, said] = [own?.line, partFrom(s)];
	if (h.line && waiting?.partWaiting && waiting.part && said && s.line?.fileId === waiting.fileId && (waiting.part.movedAt === said.movedAt || (waiting.untaken === true && waiting.part.movedAt < said.movedAt)) && !samePart(waiting.part, said)) {
		const ends = narrower(waiting.part, said);
		const points = get(pointsHere).get(waiting.fileId);
		const fields = points && !samePart(ends, said) ? partFields({ ...h, line: h.line }, points, { ...ends, movedAt: said.movedAt + 1 }) : null;
		if (fields) Object.assign(h, fields, { pending: true });
	}
	return h;
}

/**
 * Marks that wait here, of which the hiker moved one end on this phone (HikeLine.partKept): the other end is where it was
 * when this phone last heard, and may have been moved on another phone since. It is then as the account has it in `s`, with
 * all that is of the part measured again on the points here, and said later than both: sent as they were, the marks
 * would put back what was cut off there, or cut off what was put back. So before anything else is made of `s`, whichever
 * copy of the hike is the later. With nothing of the recording between the two, the move made here is given up and the
 * marks are the account's: neither phone's hiker chose to show what the other cut off. Undefined where nothing changes:
 * so too where the marks here are the earlier of the two, which give way to the account's as any earlier marks do.
 *
 * Only what the account has said by the time it is asked is heeded. What another phone sends between that answer and
 * this phone's write is not: closing that needs the write to say which marks it was made against.
 */
function otherEndHeeded(s: ServerHike, local: Hike | undefined): Hike | undefined {
	const line = local?.line;
	const side = line && keptSide(line);
	if (!local || local.deleted || !line?.part || !side || s.deleted || s.line?.fileId !== line.fileId) return undefined;
	const said = partFrom(s);
	// Only marks that stand against the account's, as the later of the two (marksStand): earlier ones give way to those
	// whole, as ever, and marks said here later than both would make an earlier move beat a later one.
	if (!marksStand(line, said)) return undefined;
	const theirs = said?.[side] ?? null;
	if (theirs === line.part[side]) return undefined;
	const points = get(pointsHere).get(line.fileId);
	if (!points) return undefined;
	const movedAt = Math.max(line.part.movedAt, said?.movedAt ?? -Infinity) + 1;
	const both = partFields({ ...local, line }, points, { ...line.part, [side]: theirs, movedAt });
	if (both) return { ...local, ...both, line: { ...both.line!, partKept: { side, movedAt } }, pending: true };
	const given = said ? partFields({ ...local, line }, points, said) : null;
	if (!given) return undefined;
	const { partWaiting: _w, ...asThere } = given.line!;
	return { ...local, ...given, line: asThere };
}

/** Writes the account's copy, or what is made of it, in the place of `local`. The points of a line it no longer has stay for now (dropLoosePoints). */
async function keep(h: Hike, local: Hike | undefined): Promise<void> {
	const before = local?.line;
	if (before && before.fileId !== h.line?.fileId) loosen(before.fileId, { ...before, visible: local.visible });
	await applyAccountHike(h);
	// Heights now known to be the map's are made sound, as every change of a line has them (applyLine).
	if (h.line?.heightsFrom && before?.fileId === h.line.fileId && !before.heightsFrom && !h.line.needsFile) await applyLine(h.line.fileId, (c) => ({ ...c }));
	// Said by the account to start or end elsewhere: its photos here are on the part now, or back where they were.
	if (local && !h.deleted && !samePart(before?.part, h.line?.part)) await pinHere(h);
}

/** Pins the photos of a hike to its part, on this phone alone. They are no reason for a run to fail. */
const pinHere = (h: Hike) => pinAgain(h).catch((e) => console.warn('sync: photos keep their old places', e));

/** The same for every hike of `me` with a part: a photo, or the points, may have come after the marks. */
async function pinParts(me: string): Promise<void> {
	const withPhotos = new Set(get(photoRecords).flatMap((p) => (p.hikeId && !p.deleted ? p.hikeId : [])));
	for (const h of [...get(hikes).values()]) {
		if (!h.deleted && h.owner === me && withPhotos.has(h.id) && !samePart(h.line?.part, null)) await pinHere(h);
	}
}

/**
 * Keeps the server's copy of a hike. Ends hidden here are never lost to a newer copy that shows them, made on a
 * phone that had not heard: they are hidden on that copy, as a new change. `notTaken`: what the account did not do of
 * what was asked. `joined`: as in fromServer. True when something now waits to be sent.
 */
async function keepServerHike(s: ServerHike, owner: string, local: Hike | undefined, joined: boolean, stored = local, notTaken?: Hike['notTaken']): Promise<boolean> {
	const h = fromServer(s, local, owner, joined);
	if (notTaken) h.notTaken = notTaken;
	if (!local?.hideEndsChosen || h.hideEnds || h.deleted) {
		await keep(h, local);
		return h.pending;
	}
	// Later than the copy it changes, even by a clock that is behind.
	const updatedAt = new Date(Math.max(Date.parse(now()), Date.parse(h.updatedAt) + 1)).toISOString();
	let hidden: Hike = { ...h, hideEnds: true, hideEndsChosen: true, updatedAt, pending: true };
	// Of the part that came, which may be another than the one written here.
	const summary = summaryNow(h, shownLine(h));
	if (summary) {
		// Without the line to measure, everything that could show the ends goes.
		hidden = withSummary(hidden, summaryAfterHideEnds(hidden, summary, shownLine(hidden)) ?? summary);
	}
	// Changed here meanwhile: that change is newer, waits to be sent, and has the choice with it.
	if (get(hikes).get(h.id) !== stored) return true;
	await keep(hidden, local);
	return true;
}

const problemDetail = (error: unknown) => detailOr(error, "The server didn't accept this hike.");

/** Instants compare as times: the server may drop zero millis ("…:00Z" vs "…:00.000Z"). */
const time = (iso: string) => Date.parse(iso);

/** Sends the file of every line of `me` (or of no account) that has yet to go up and is due. True when one failed as none should. */
async function uploadLines(me: string): Promise<boolean> {
	let failed = false;
	const due = [...get(hikes).values()].filter((h) => !h.deleted && (h.owner === null || h.owner === me) &&
		h.line && !h.line.uploaded && h.line.held !== 'shared' && (h.line.nextTryAt ?? 0) <= Date.now() && get(pointsHere).has(h.line.fileId));
	for (const { id } of due) {
		// Read now: the hiker may have deleted it since.
		const h = get(hikes).get(id);
		if (!h?.line || h.line.uploaded) continue;
		try {
			await uploadLine(h);
		} catch (e) {
			if (e instanceof Offline || e instanceof Stop) throw e;
			failed = true;
		}
	}
	return failed;
}

/** What an answer to `sent` settles of the hike as it is now, which was changed meanwhile and goes again. */
function heard(current: Hike, sent: Hike, s: ServerHike): Hike {
	const { nextTryAt: _n, attempts: _a, ...next } = current;
	if (sent.lineRemoved && !next.line) {
		delete next.lineRemoved;
		delete next.removedFile;
	}
	const [line, said] = [next.line, s.line?.fileId === next.line?.fileId ? partFrom(s) : undefined];
	// Not so when they were moved again since, or the account has others or no such line.
	if (line?.partWaiting && said && line.part?.movedAt === sent.line?.part?.movedAt && samePart(line.part, sent.line?.part) && samePart(line.part, said)) {
		next.line = { ...line, part: said };
		delete next.line.partWaiting;
	}
	if (next.line?.untaken && s.line?.fileId === next.line.fileId) {
		next.line = { ...next.line };
		delete next.line.untaken;
		delete next.line.attempts;
	}
	return next;
}

/** The hike with its line still to go up, though it had: the account has not got it. */
function unsent(h: Hike & { line: HikeLine }, refused?: string): Hike {
	const { untaken: _u, refused: _r, held: _h, ...line } = h.line;
	return { ...h, line: { ...line, uploaded: false, ...backedOff(line.attempts), ...(refused && { refused }) } };
}

/** Whether the deletion of the hike may be sent: the line it takes from the account has its points here by now, or is nothing's here. */
async function fetchedFirst(client: Client, me: string, id: string, fileId: string): Promise<boolean> {
	if (!get(trackRecords).some((t) => t.id === fileId)) return true;
	// The line is still the deleted hike's there, and is had only through it.
	await fetchLine(me, fileId, () => client.GET('/api/v2/hikes/{id}/line/file', { params: { path: { id } } }));
	return get(pointsHere).has(fileId);
}

/**
 * A hike here with the recording of another, which the account has just answered without its line (`back`), heeds the marks
 * of that other, the hike made for the recording. Where that one lost its line, they are the marks left on it, and the account
 * gives the line only with those or later ones. Where it has its line still, they are that line's, and the account takes no
 * line that is wider than it on one side and narrower on the other. The hike takes the narrower of the two on each side, said
 * later than both (as the marks left, where it is just those): what was cut off on one phone is not shown because of another.
 * All that is of the part is measured on the points here, and the hike is sent again; its file is taken to be there after all.
 *
 * Only for such a hike, and never on what is known before the account has answered: one that the account has with its line
 * may have been cut shorter on another phone since, and marks made here, which are later than any, would undo that.
 *
 * With nothing in both: marks of its own are kept, and said later than those left, so that the account takes them. Where the
 * other hike has its line still, which the account then never gives up, or this one has no marks of its own, which would
 * send the whole recording, no line is sent and its file is tried no more; the hiker is told why (NOTHING_IN_BOTH). Such a
 * hike is looked at again in every run, as either part may have been moved. True when one is to be sent.
 */
async function takeLeftParts(me: string, back: ReadonlySet<string>): Promise<boolean> {
	let taken = false;
	for (const id of [...get(hikes).keys()]) {
		// Read now: the hiker may have changed it while the one before was written.
		const h = get(hikes).get(id);
		if (!h?.line || h.deleted || (h.owner !== null && h.owner !== me) || h.line.fileId === id || !oursAlone(h.line)) continue;
		const { line } = h;
		const keptOut = line.refused === NOTHING_IN_BOTH;
		if (!back.has(id) && !keptOut) continue;
		/** To be sent as this, with its file taken to be there. */
		const send = async (next: Hike): Promise<void> => {
			const { nextTryAt: _n, refused: _r, ...rest } = next.line!;
			await applyServerHike({ ...next, line: { ...rest, uploaded: true, untaken: true }, pending: true });
			taken = true;
		};
		const made = get(hikes).get(line.fileId);
		const giver = made && !made.deleted && made.owner === me ? made : undefined;
		const has = giver?.line?.fileId === line.fileId;
		const marks = has ? giver!.line!.part : giver?.leftPart?.fileId === line.fileId ? giver.leftPart : undefined;
		const own = line.part;
		const ends = narrower(own ?? { from: null, to: null }, marks);
		// Marks left that the hike's own are later than, or are: it is not they that keep the line out. The file is lost there,
		// and goes up again. One kept out so goes as it is.
		const laterOrSame = own !== undefined && marks !== undefined && (own.movedAt > marks.movedAt || (own.movedAt === marks.movedAt && samePart(own, marks)));
		if (!marks || (!has && laterOrSame)) {
			if (keptOut) await send(h);
			continue;
		}
		const points = get(pointsHere).get(line.fileId)!;
		const asTheirs = samePart(ends, marks);
		const after = Math.max(marks.movedAt, own?.movedAt ?? -Infinity) + 1;
		const both = partFields({ ...h, line }, points, { ...ends, movedAt: asTheirs && !has ? marks.movedAt : after });
		if (both) {
			const next: Hike = { ...h, ...both };
			if (asTheirs) Object.assign(next, { startedAt: giver!.startedAt ?? next.startedAt, finishedAt: giver!.finishedAt ?? next.finishedAt });
			await send(next);
			continue;
		}
		const kept = !has && own && !samePart(own, null) ? partFields({ ...h, line }, points, { from: own.from, to: own.to, movedAt: after }) : null;
		if (kept) await send({ ...h, ...kept });
		else if (!keptOut) {
			const { nextTryAt: _n, attempts: _a, held: _h, ...rest } = line;
			await applyServerHike({ ...h, line: { ...rest, uploaded: true, untaken: true, refused: NOTHING_IN_BOTH } });
		}
	}
	return taken;
}

/** A deletion made by the join of a hike to its recording (library/join.ts), and not by the hiker, that is due to be sent. */
const joinsDeletion = (h: Hike, me: string): boolean =>
	h.deleted && h.pending && h.goneByJoin !== undefined && h.owner === me && (h.nextTryAt ?? 0) <= Date.now() && !heldUnanswered(h.id);
/** The live hike here with the recording of this one, made for it. */
const holderOf = (id: string, me: string): Hike | undefined =>
	[...get(hikes).values()].find((h) => !h.deleted && h.owner === me && h.id !== id && h.line?.fileId === id);

/**
 * Before a join's deletion of the hike made for a recording is sent, the account is asked what that hike has now: another
 * phone lists it until it hears of the deletion, and what is written in it there, which the account takes, would be deleted
 * with it, unseen here, as nothing is heard of a hike that waits to be deleted. The photos are asked for first and the hikes
 * last, all of them, as only a hike that changed is in what is asked for since last time, and that may have been passed
 * over already. What it has more than when the two were joined is carried over first (beforeGone), or the hike is kept, as
 * the account has it, and its deletion is dropped. `unread`: the account did not say, and the deletion waits: it is never
 * sent unread. What reaches the account in the one request between the asking and the deletion still goes with it.
 */
async function askedFirst(client: Client, me: string, sent: Hike): Promise<'send' | 'wait' | 'keep' | 'unread'> {
	try {
		await pullPhotos(client, me);
	} catch (e) {
		if (e instanceof Offline || e instanceof Stop) throw e;
		return 'unread';
	}
	let [since, made, holder]: [number, ServerHike | undefined, ServerHike | undefined] = [0, undefined, undefined];
	for (;;) {
		const res = await request(() => client.GET('/api/v2/hikes', { params: { query: { since } } }));
		stillSignedInAs(me);
		if (!res.data) return 'unread';
		for (const s of res.data.hikes) {
			if (s.id === sent.id) made = s;
			else if (!s.deleted && s.line?.fileId === sent.id) holder = s;
		}
		if (!res.data.hasMore) break;
		since = res.data.next;
	}
	// Never there: nothing goes with it. Deleted there already, it has nothing, and the answer to this one says so.
	if (!made) return 'send';
	// It has the recording again there, as where the hike that had it was deleted and the hiker read a file of theirs in: its
	// file would go with it. Only a hike with a line takes a file along, so with none this deletion takes no recording,
	// whatever became of the other hike.
	if (made.line) {
		await keep(fromServer(made, undefined, me), undefined);
		return 'keep';
	}
	// The hike that has the recording is other there than here, changed or shared as this was asked: it is heard of first, with the next run.
	const here = holderOf(sent.id, me);
	if (here && !here.pending && (holder?.id !== here.id || time(holder.updatedAt) !== time(here.updatedAt))) return 'wait';
	const { title, notes, description, review } = made;
	const go = await beforeGone(me, sent.id, { title, notes, description, ...(review && { review: cleanReview(review) }) });
	// As the account has it, in place of its deletion.
	if (go === 'keep') await keep(fromServer(made, undefined, me), undefined);
	return go;
}

/**
 * Asks the account what it has had since this phone last heard, for the hikes of which one end was moved here, before they
 * are sent (otherEndHeeded). Nothing else is made of the answer, and it is asked for again after all is sent (pull): a
 * run sends what is here before it hears the rest, and much rests on that order.
 */
async function otherEndsHeard(client: Client, me: string): Promise<void> {
	// From the start, not from where the last pull got to: a pull passes over the account's copy of a hike that waits here, and moves on.
	let since = 0;
	for (;;) {
		const res = await request(() => client.GET('/api/v2/hikes', { params: { query: { since } } }));
		stillSignedInAs(me);
		if (!res.data) throw new Error(`GET ${res.response.status}`);
		for (const s of res.data.hikes) {
			const local = get(hikes).get(s.id);
			const heeded = local?.owner === me ? otherEndHeeded(s, local) : undefined;
			if (heeded) await applyServerHike(heeded);
		}
		if (!res.data.hasMore) break;
		since = res.data.next;
	}
}

/** Marks to be sent of which the hiker moved one end here: the other is to be as the account has it by now (otherEndHeeded). */
const oneEndMoved = (h: Hike, me: string): boolean =>
	!h.deleted && h.pending && h.owner === me && h.line !== null && keptSide(h.line) !== undefined && (h.nextTryAt ?? 0) <= Date.now();

/** Sends each hike of `me` (or of no account) that waits to and is due. One the server fails waits, and holds back no other. True when one did. `lostFiles` is given those whose file the account seems to have lost. */
async function push(client: Client, me: string, lostFiles = new Set<string>()): Promise<boolean> {
	let failed = false;
	// A join's deletion is to be sent: all is heard first, as the hike that has the recording is to be as the account has it (askedFirst).
	if ([...get(hikes).values()].some((h) => joinsDeletion(h, me))) {
		try {
			await pull(client, me);
		} catch (e) {
			if (e instanceof Offline || e instanceof Stop) throw e;
			failed = true;
		}
	}
	// One end of a hike was moved here: the other may have been moved on another phone since. Unasked, such a hike waits.
	let endsHeard = true;
	if ([...get(hikes).values()].some((h) => oneEndMoved(h, me))) {
		try {
			await otherEndsHeard(client, me);
		} catch (e) {
			if (e instanceof Offline || e instanceof Stop) throw e;
			failed = true;
			endsHeard = false;
		}
	}
	const asked = new Set<string>();
	const queue = [...get(hikes).values()].filter((h) =>
		(h.pending || (h.routeFirstWaiting && !h.deleted && !h.syncError)) && (h.owner === null || h.owner === me) && (h.nextTryAt ?? 0) <= Date.now()
		&& (endsHeard || !oneEndMoved(h, me)));
	const joins = await joinedHere(me);
	/** Joined to its recording here (library/join.ts), which the account has not answered for. */
	const unansweredJoin = (h: Hike) => joins.has(h.id) && !!h.line && (!h.line.uploaded || h.line.untaken === true);
	const again = new Set<string>();
	const sendAgain = (id: string) => {
		if (again.has(id)) return;
		again.add(id);
		queue.push(get(hikes).get(id)!);
	};
	for (const sent of queue) {
		// The file would go with it: it waits until the account has the line on the hike that has it here.
		if (sent.deleted && heldUnanswered(sent.id)) continue;
		if (joinsDeletion(sent, me)) {
			const go = await askedFirst(client, me, sent);
			if (go === 'unread') failed = true;
			// What was carried goes now, and this after it, asked for once more.
			const to = go === 'wait' && !asked.has(sent.id) ? holderOf(sent.id, me) : undefined;
			if (to?.pending && (to.nextTryAt ?? 0) <= Date.now()) {
				asked.add(sent.id);
				if (!queue.includes(to)) queue.push(to);
				queue.push(sent);
			}
			if (go !== 'send') continue;
		}
		// Shared since: whom it is shared with are not to be given the line for it.
		if (!sent.deleted && sent.visibility !== 'PRIVATE' && unansweredJoin(sent)) {
			await takeApartUnsent(me, sent.id);
			const h = get(hikes).get(sent.id);
			if (h?.pending && !h.line) queue.push(h);
			continue;
		}
		if (sent.deleted && sent.fetchFirst && !(await fetchedFirst(client, me, sent.id, sent.fetchFirst))) {
			const h = get(hikes).get(sent.id);
			if (h) await applyServerHike({ ...h, ...backedOff(h.attempts) });
			continue;
		}
		const body = toWrite(sent);
		const res = await request(() => client.PUT('/api/v2/hikes/{id}', { params: { path: { id: sent.id } }, body }));
		const current = get(hikes).get(sent.id);
		const status = res.response.status;
		if (res.data) {
			// The server now holds this hike under `me`. Record that even if the user signed out
			// meanwhile, or it would stay unowned and show up for the next person on this phone.
			if (current === sent) {
				const s = res.data;
				// Its file went up and the account still has no line: storage has lost it, and it goes up again.
				// Not so when it was the marks the account has that kept it out: it goes again with others (withMarks).
				const [said, part] = [partFrom(s), sent.line?.part];
				const keptOut = said !== undefined && !(part && (part.movedAt > said.movedAt || (part.movedAt === said.movedAt && samePart(part, said))));
				// Nor when it is shared there by now, where a join is taken apart again, above.
				const joined = unansweredJoin(sent);
				const lost = body.line && !s.line && !s.deleted && sent.line?.untaken && !keptOut && !(s.visibility !== 'PRIVATE' && joined);
				if (lost) lostFiles.add(sent.id);
				const unheard = body.knowsNoLine === true && s.line !== null && !s.deleted;
				// A join's deletion was nobody's wish: the hike is back as the account has it, and nothing is said of it.
				const notTaken = unheard && sent.deleted && !sent.goneByJoin ? 'deletion' : unheard && wider(sent.visibility, s.visibility) ? 'sharing' : undefined;
				// Its hidden ends were put on a newer copy: sent once more now, or with the next sync.
				if (await keepServerHike(s, me, lost ? unsent({ ...sent, line: sent.line! }) : current, joined, current, notTaken)) sendAgain(sent.id);
			}
			// Edited while in flight: the server's answer is already stale. Claim it and keep it queued.
			else if (current) await applyServerHike({ ...heard(current, sent, res.data), owner: me });
			stillSignedInAs(me);
			continue;
		}
		stillSignedInAs(me);
		if (status === 409 && body.line && problemDetail(res.error) === LINE_TAKEN) {
			// The rest of the hike goes without it, now. The hiker is told, and its points stay.
			if (current?.line?.fileId === body.line.fileId) await applyServerHike(unsent({ ...current, line: current.line }, LINE_TAKEN));
			if (current === sent) sendAgain(sent.id);
		} else if (status === 400 || status === 409) {
			// Keep the data; the next edit, sign-in or app start re-queues it.
			if (current === sent) {
				const { nextTryAt: _n, attempts: _a, ...rest } = current;
				await applyServerHike({ ...rest, pending: false, syncError: problemDetail(res.error) });
			}
		} else if (status === 401) {
			throw new Error(`PUT ${status}`); // the session has already decided
		} else {
			failed = true;
			// Changed meanwhile, it is another thing to send, and goes with the next run.
			if (current === sent) await applyServerHike({ ...current, ...backedOff(current.attempts) });
		}
	}
	return failed;
}

/**
 * Two hikes here with one line, once the account has it with the hiker's other hike: the one whose id is the file's,
 * made with the recording, is left without it on this phone, as it is there. Nothing is sent for that, and it is
 * never deleted here: what is written in it, or said of it on another phone, only the account knows.
 */
async function settleTwins(me: string): Promise<void> {
	for (const own of [...get(hikes).values()]) {
		if (own.deleted || own.owner !== me || !own.line || own.pending || !own.line.uploaded || own.line.untaken || own.id === own.line.fileId) continue;
		const made = get(hikes).get(own.line.fileId);
		if (!made || made.deleted || made.line?.fileId !== own.line.fileId || (made.owner !== null && made.owner !== me)) continue;
		const { measuredOn: _on, repairSent: _r, ...rest } = made;
		await applyServerHike({ ...rest, line: null, visible: false });
	}
}

/** Takes the account's changes since last time, then the files of lines still without their points. True when a hike now waits to be sent. */
async function pull(client: Client, me: string): Promise<boolean> {
	const key = `syncCursor:${me}`;
	let since = (await getMeta<number>(key)) ?? 0;
	let waiting = false;
	const joins = await joinedHere(me);
	for (;;) {
		const res = await request(() => client.GET('/api/v2/hikes', { params: { query: { since } } }));
		stillSignedInAs(me);
		if (!res.data) throw new Error(`GET ${res.response.status}`);
		for (const s of res.data.hikes) {
			let local = get(hikes).get(s.id);
			// Never another account's record.
			if (local && local.owner !== null && local.owner !== me) continue;
			// First, and whichever copy is the later: an end that was not moved here is where the account has it.
			const heeded = otherEndHeeded(s, local);
			if (heeded) {
				await applyServerHike(heeded);
				local = get(hikes).get(s.id);
				if (heeded.pending) waiting = true;
			}
			// A delete is final, whichever is the later: the account's own, and one made here that it has not heard of.
			if (!s.deleted && local?.deleted && local.pending) continue;
			if (s.deleted || !local || !local.pending || time(s.updatedAt) >= time(local.updatedAt)) {
				if (await keepServerHike(s, me, local, joins.has(s.id))) waiting = true;
				// A recording's own hike that was not here: it may be the other half of a hike with no line.
				if (!hasOwnRecording(local) && hasOwnRecording(get(hikes).get(s.id))) await lookAgain(me);
			}
		}
		since = res.data.next;
		await setMeta(key, since);
		if (!res.data.hasMore) break;
	}
	await settleTwins(me);
	for (const h of [...get(hikes).values()]) {
		if (!h.deleted && h.owner === me && h.line && !get(pointsHere).has(h.line.fileId)) await downloadLine(h);
	}
	stillSignedInAs(me);
	return waiting;
}

/**
 * Joins hikes split from their recordings (library/join.ts), after a run that heard all there is and failed in nothing.
 * The account is asked once more before each thing is sent: whom a hike is shared with, and the marks of the hike made
 * for the recording, its notes and its photos, may have changed since, and decide on it. Before that, what was put here on
 * such a hike that another phone has joined goes along. True when something failed.
 */
async function joinSplit(client: Client, me: string): Promise<boolean> {
	if (hasLeft(me)) {
		// Asked once more, as whom the hike is shared with decides on it; and then after each thing sent.
		if ((await pull(client, me)) && (await push(client, me))) return true;
		for (let i = 0; i < 4 && (await carryOver(me)); i++) {
			if (await push(client, me)) return true;
			await pushPhotos(client, me, { mayUpload: () => mayUploadPhotos() });
		}
	}
	let waits = await joinSplitHikes(me);
	// Joined, narrowed, and the made hike deleted, each heard before the next. What is left waits for the next run.
	for (let i = 0; waits && i < 4; i++) {
		await pull(client, me);
		await pullPhotos(client, me);
		waits = await joinSplitHikes(me);
		if (await push(client, me)) return true;
	}
	return false;
}

async function runOnce(): Promise<void> {
	const me = get(session)?.id ?? null;
	const client = api();
	if (me === null || client === null) return;
	if (typeof navigator !== 'undefined' && navigator.onLine === false) {
		setStatus(me, 'offline');
		return;
	}
	// With none in memory, what the account sends would be written over what is here and was never sent.
	if (get(journalUnreadable)) {
		setStatus(me, 'error', HIKES_UNREADABLE);
		return;
	}
	setStatus(me, 'syncing');
	try {
		await requeued;
		await loadTracks();
		// Before anything is sent: the hike may have been shared on another phone since.
		await takeApartUnsent(me);
		// The file of a line first: the account takes a line only once that is there. A failure never holds back
		// the hikes and reports: only no signal or a sign-out ends the run here; anything else shows as an error
		// once the rest has run.
		const linesFailed = await uploadLines(me);
		stillSignedInAs(me);
		const lostFiles = new Set<string>();
		let hikesFailed = await push(client, me, lostFiles);
		// After the hikes, as a hike that took a route's line takes the route away. A failure here never holds back the rest.
		let routesFailed = false;
		const routePhase = async (fn: () => Promise<boolean | void>): Promise<boolean | void> => {
			try {
				return await fn();
			} catch (e) {
				if (e instanceof Offline || e instanceof Stop) throw e;
				routesFailed = true;
			}
		};
		await routePhase(() => pushRoutes(me));
		stillSignedInAs(me);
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
		// After the hikes: a photo waits for its hike on the server. A failure here, as with the
		// files of lines, never holds back the rest.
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
		const waiting = await pull(client, me);
		// The marks of the hike made for a recording, which may be heard of only now, may be why one was not given its line.
		const taken = await takeLeftParts(me, lostFiles);
		if ((waiting || taken) && (await push(client, me))) hikesFailed = true;
		// After the hikes: one that took a route's line on another phone is then here when the route goes.
		let allHeard = false;
		const routesWait = await routePhase(async () => {
			const waiting = await pullRoutes(me);
			allHeard = true;
			return waiting;
		});
		if (routesWait) await routePhase(() => pushRoutes(me));
		// After the hikes (a hike's tick shows only with its hike) and before the photos (a visit's photo needs its visit).
		await visitPhase(() => pullVisits(client, me));
		await photoPhase(() => pullPhotos(client, me));
		await pinParts(me);
		// Route notes last: private planning notes, never in the way of the hikes and reports.
		await pushNotes(client, me);
		await pullNotes(client, me);
		// Last, and only in a run that heard all there is of hikes and routes: one cut short leaves them to the next.
		if (allHeard) await dropLoosePoints();
		if (linesFailed || hikesFailed || routesFailed || visitsFailed || photosFailed) {
			setStatus(me, 'error');
			return;
		}
		// Only now is what is here what the account has: figures an older build got wrong are put right on both.
		if (await repairFigures(me)) {
			await uploadLines(me);
			hikesFailed = await push(client, me);
			await routePhase(() => pushRoutes(me));
			if (hikesFailed || routesFailed) {
				setStatus(me, 'error');
				return;
			}
		}
		if (await joinSplit(client, me)) {
			setStatus(me, 'error');
			return;
		}
		engine.set({ user: me, status: 'idle', lastSyncedAt: now(), message: null });
	} catch (e) {
		if (e instanceof Outdated) setStatus(me, 'error', OUTDATED);
		else if (e instanceof Offline || e instanceof OutboxOfflineError) setStatus(me, 'offline');
		else if (e instanceof Stop) setStatus(me, 'idle'); // signed out or switched user; that change triggers its own run
		else setStatus(me, 'error');
	}
}

/**
 * Gives every hike, route, photo and ticked place the server refused one more try, so a fix on the server heals it
 * without an edit. Its syncError stays until the server answers again. The hikes' store updates
 * before this returns (only the disk write is awaited); the rest are written when it resolves. A line's
 * file that was refused is tried again too, without its wait, and so is one held until the hiker's address is
 * verified, a route's as well: they may just have done that.
 */
export function requeueRefused(me: string): Promise<void> {
	const refused = [...get(hikes).values()].filter(
		(h) => ((h.syncError && !h.pending) || h.line?.refused || h.line?.held === 'unverified') && (h.owner === null || h.owner === me)
	);
	const hikesDone = Promise.all(refused.map((h) => {
		const line = h.line && { ...h.line };
		// More uploads are no nearer for it.
		if (line?.held !== 'too-many') delete line?.nextTryAt;
		return applyServerHike({ ...h, line, pending: h.pending || h.syncError !== undefined });
	}));
	// At app start the routes may not be read yet.
	const routesDone = loadRoutes().then(() => Promise.all(get(ownRouteRecords)
		.filter((r) => r.owner === null || r.owner === me)
		.map((r) => applyRoute(r.id, (c) => {
			if (c?.held === 'unverified') return { ...c, nextTryAt: undefined };
			return c?.syncError && !c.pending ? { ...c, pending: true } : undefined;
		}))));
	const photosDone = loadPhotos().then(() => Promise.all(get(photoRecords)
		.filter((p) => p.syncError && !p.pending && (p.owner === null || p.owner === me))
		.map((p) => applyServerPhoto(p.id, (c) => (c?.syncError && !c.pending ? { ...c, pending: true } : undefined)))));
	const visitsDone = loadVisits().then(() => Promise.all(get(visitRecords)
		.filter((x) => x.syncError && !x.pending && (x.owner === null || x.owner === me))
		.map((x) => applyServerVisit(x.id, (c) => (c?.syncError && !c.pending ? { ...c, pending: true } : undefined)))));
	return Promise.all([hikesDone, routesDone, photosDone, visitsDone]).then(() => undefined);
}

/** The latest sign-in's requeue: a run sends nothing until it has landed. */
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

	const offSession = session.subscribe((s) => {
		const id = s?.id ?? null;
		// Sign-in, or the session restored at app start: retry refused hikes once, then sync.
		if (id !== null && id !== user) {
			// A failed disk write rolls back; the retry waits for next time. The run waits for the
			// refused records to be queued again (the hikes already are when this returns).
			requeued = requeueRefused(id).catch(() => undefined);
			trigger();
		}
		user = id;
	});
	const debounced = () => {
		if (timer) clearTimeout(timer);
		timer = setTimeout(() => { timer = null; trigger(); }, DEBOUNCE_MS);
	};
	const offWrite = onLocalWrite(debounced);
	const offRouteWrite = onRouteWrite(debounced);
	const offPhotoWrite = onPhotoWrite(debounced);
	const offVisitWrite = onVisitWrite(debounced);
	// Wi-Fi only turned off: the photos it held back may go now.
	let wifiOnly = get(photosWifiOnly);
	const offWifiOnly = photosWifiOnly.subscribe((on) => {
		if (wifiOnly && !on) trigger();
		wifiOnly = on;
	});
	// Premium came on: the photos a free limit held may go now.
	let premium = get(isPremium);
	const offPremium = isPremium.subscribe((on) => {
		if (!premium && on) trigger();
		premium = on;
	});
	// A report or answer is one deliberate act, not typing: send it at once.
	const offOutbox = onOutboxWrite(trigger);
	const onVisible = () => { if (document.visibilityState === 'visible') trigger(); };
	window.addEventListener('online', trigger);
	document.addEventListener('visibilitychange', onVisible);

	return () => {
		offSession();
		offWrite();
		offRouteWrite();
		offPhotoWrite();
		offVisitWrite();
		offWifiOnly();
		offPremium();
		offOutbox();
		if (timer) clearTimeout(timer);
		window.removeEventListener('online', trigger);
		document.removeEventListener('visibilitychange', onVisible);
	};
}
