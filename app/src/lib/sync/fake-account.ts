import type { components } from '$lib/api/schema';
import type { StoredSession, TokenStorage } from '$lib/account/session';

/**
 * The account, for tests: hikes and routes to follow at /api/v2 by the rules of the server's HikeService,
 * OwnRouteService and LineFiles, the storage beside it, and the rest of what a run speaks to as far as its order
 * needs. `fetch` serves both the API (BASE) and the storage (R2): give it to configureSession, and stub the global one with it.
 */

type Schemas = components['schemas'];
type Part = Schemas['LinePart'];
export type ServerHike = Schemas['Hike'];
export type HikeWrite = Schemas['HikeWrite'];
export type ServerRoute = Schemas['OwnRoute'];
export type RouteWrite = Schemas['OwnRouteWrite'];

export const BASE = 'http://srv';
const R2 = 'http://r2';
/** Signed in to with an email that starts with the letter, or with the token "tok-<letter>". */
export const USERS: Record<string, { id: string; displayName: string; initials: string }> = {
	a: { id: 'user-a', displayName: 'Anele', initials: 'A' },
	b: { id: 'user-b', displayName: 'Bongi', initials: 'B' }
};
export const LINE_TAKEN = 'Another hike has that line.';
export const QUOTA_FULL = 'Your hikes and routes fill the 200 MB an account can keep. Delete some to add more.';
const MAX_FILE_BYTES = 5_000_000;
const HOUR = 60 * 60_000;
/** The day in South Africa, as the server reads a date. */
const saDay = (at: number) => new Date(at + 2 * HOUR).toISOString().slice(0, 10);

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
/** Spring writes an instant without zero millis: the app must not compare them as strings. */
const instant = (iso: string) => new Date(iso).toISOString().replace('.000Z', 'Z');
const instantOrNull = (iso: string | null | undefined) => (iso == null ? null : instant(iso));
const ms = (iso: string) => Date.parse(iso);
/** Whether `a` is before `b`; an end that is not said bounds nothing. */
const before = (a: string | null | undefined, b: string | null | undefined) => a != null && b != null && ms(a) < ms(b);
const sameEnds = (a: Part, b: Part) => (['from', 'to'] as const).every((k) => instantOrNull(a[k]) === instantOrNull(b[k]));

class Refused extends Error {
	constructor(readonly status: number, readonly detail: string) { super(detail); }
}

/** A signed-in session's storage, in memory. */
export function memoryStorage(): TokenStorage {
	let v: StoredSession | null = null;
	return { load: () => v, save: (s) => { v = s; }, clear: () => { v = null; } };
}

export function fakeAccount() {
	const hikes = new Map<string, { owner: string; hike: ServerHike }>();
	const routes = new Map<string, { owner: string; route: ServerRoute }>();
	/** The files in storage, by key. */
	const objects = new Map<string, Blob>();
	/** The size each upload link was signed for: storage takes no other. */
	const signed = new Map<string, number>();
	const revisions = new Map<string, number>();
	/** The photos, by id, each as it was last written; they go with their hike. Only one that a phone sent, and so has a revision, is in what a pull brings. */
	const photos = new Map<string, Partial<Schemas['Photo']> & { owner?: string; hikeId: string | null; deleted: boolean }>();
	/** When each upload link was asked for, by person. */
	const asked = new Map<string, number[]>();
	/**
	 * Every call that matters in the order it came: "upload:<file>", "r2put:<file>", "hike:<id>", "hikes:get", "file:<hike>",
	 * "r2get:<file>", "route-upload:<id>", "route:<id>", "routes:get", "route-file:<id>", "visit:<id>", "visits:get",
	 * "photo-upload:<id>", "photos:get", "report:<id>", "confirm:<report>", "notes".
	 */
	const log: string[] = [];
	const hikePuts: { user: string; id: string; body: HikeWrite }[] = [];
	const hikeGets: { user: string; since: number }[] = [];
	const routeGets: { user: string; since: number }[] = [];
	const routePuts: { user: string; id: string; body: RouteWrite }[] = [];
	const reportPuts: { user: string; id: string; body: { routeId?: string; hikeId?: string } }[] = [];
	const confirms: { user: string; reportId: string; answer: string }[] = [];
	/** Calls to an address of before hikes had their lines, that no build of now makes. */
	const oldCalls: string[] = [];
	/** Ids of hikes answered 400, as if what is written in them could not be kept, those of hikes and routes answered as `net.failWith` says (routes always 500), and of routes answered what cannot be read. */
	const refuse = new Set<string>();
	const fail = new Set<string>();
	const garble = new Set<string>();
	const net = {
		/** What those in `fail` are answered. */
		failWith: 500,
		/** What a hike's line's file is answered when it is asked for: 200 as it is. */
		lineFile: 200,
		down: false, r2Down: false, r2Put: 200, r2Get: 200,
		/** The person's address is confirmed: else no file may go up. */
		verified: true,
		/** What all the files of a person may come to. */
		quota: 200_000_000,
		maxFile: MAX_FILE_BYTES,
		/** Upload links a person may ask for in an hour. */
		uploadsAnHour: 30,
		/** Storage does not answer the server, which then saves a hike without its line. */
		headBroken: false,
		/** The figures of a hike or a route stay as the account has them, whatever is sent. */
		figuresStay: false,
		/** The server's own time, that no write is kept as later than. Null: the clock's. */
		clock: null as string | null,
		/** Paths that begin with one of these answer 410. */
		gone: [] as string[],
		hikePullBroken: false, routePullBroken: false, photosBroken: false, visitsBroken: false, photoStorage: false
	};
	let pageSize = 500;
	let gate: Promise<void> | null = null;
	const held = { count: 0 };

	const key = (owner: string, fileId: string) => `tracks/${owner}/${fileId}.json.gz`;
	const next = (counter: string) => {
		const n = (revisions.get(counter) ?? 0) + 1;
		revisions.set(counter, n);
		return n;
	};
	const now = () => ms(net.clock ?? new Date(Date.now()).toISOString());
	const liveHikes = (owner: string) => [...hikes.values()].filter((r) => r.owner === owner && !r.hike.deleted).map((r) => r.hike);
	const hikeWith = (owner: string, fileId: string) => liveHikes(owner).find((h) => h.line?.fileId === fileId);
	const heldByAnother = (owner: string, id: string, fileId: string) => {
		const h = hikeWith(owner, fileId);
		return h !== undefined && h.id !== id && h.id !== fileId;
	};
	const deleteUnused = (owner: string, fileId: string) => {
		const route = routes.get(fileId);
		if (!hikeWith(owner, fileId) && !(route?.owner === owner && !route.route.deleted)) objects.delete(key(owner, fileId));
	};
	const mark = (n: number | null | undefined) => n ?? -1;

	/** Refused as HikeService and OwnRouteLines refuse it, as far as a phone could send it. */
	function checkHike(id: string, w: HikeWrite, stored: ServerHike | undefined): void {
		const bad = (detail: string) => { throw new Refused(400, detail); };
		if (w.routeId === 'bad' || refuse.has(id)) bad('That route does not exist.');
		const stands = stored && (w.lineRemoved || stored.line || (stored.routeId === null && !stored.title.trim()));
		if (!w.routeId && !w.deleted && !w.title?.trim() && !w.line && !stands) bad('A hike needs a route, a title or a line.');
		if ((w.title ?? '').length > 120) bad('A title can be at most 120 characters.');
		if ((w.description ?? '').length > 5000) bad('A description can be at most 5000 characters.');
		if (w.line && w.knowsNoLine) bad('A write cannot both bring a line and know of none.');
		if (w.notes.length > 5000) bad('Notes can be at most 5000 characters.');
		if (w.date && (w.date < '1950-01-01' || w.date > saDay(now() + 24 * HOUR))) bad('The date must be between 1950-01-01 and tomorrow.');
		if (w.finishedAt) {
			if (!w.startedAt) bad('A finished hike needs a start time.');
			else if (ms(w.finishedAt) < ms(w.startedAt)) bad('A hike cannot finish before it starts.');
		}
		if (w.review && !w.deleted) checkReview(w, w.review, bad);
		if ([w.plan?.approach, w.plan?.main, w.plan?.exit].some((leg) => (leg ?? '').length > 200)) bad('Plan route ids can be at most 200 characters.');
		if (w.summary && new Blob([JSON.stringify(w.summary)]).size > 64 * 1024) bad('A hike summary can be at most 64 KB.');
		if (w.deleted) return;
		for (const [n, most, whole] of [[w.distanceM, 5_000_000, false], [w.ascentM, 100_000, true], [w.movingS, 2_592_000, true], [w.figuresMark, 10_000, true]] as const) {
			if (n != null && !(n >= 0 && n <= most && (!whole || Number.isInteger(n)))) bad('A figure is out of range.');
		}
		if (!w.line) return;
		if (w.lineRemoved) bad('A write cannot both bring a line and remove it.');
		if (w.line.startedAt && w.line.endedAt && ms(w.line.endedAt) < ms(w.line.startedAt)) bad('A line cannot end before it starts.');
		const { part } = w.line;
		if (part && (!part.movedAt || (part.from && part.to && !before(part.from, part.to)) || before(w.line.startedAt, part.from) || before(w.startedAt, part.from)
			|| before(part.to, w.line.endedAt) || before(part.to, w.finishedAt))) bad("A hike's line must be inside the part of its recording that is the hike.");
		checkLine(w.line.bbox, w.line.line);
	}
	function checkReview(w: HikeWrite, r: NonNullable<HikeWrite['review']>, bad: (detail: string) => never): void {
		if (r.difficulty == null && r.enjoyment == null && r.safety == null && r.navigation == null && r.water == null && !r.note?.trim()) bad('A review needs at least one answer.');
		if (r.enjoyment != null && (r.enjoyment < 1 || r.enjoyment > 5)) bad('Enjoyment is a rating from 1 to 5.');
		if ((r.note ?? '').length > 2000 || (r.safetyNote ?? '').length > 1000) bad('That review is too long.');
		if (r.safetyNote != null && r.safety == null) bad('Say whether it felt safe before saying what happened.');
		if (w.startedAt && !w.finishedAt) bad('Finish the hike before reviewing it.');
		if (w.date && w.date > saDay(now())) bad("You can review a hike once it's happened.");
	}
	function checkLine(bbox: number[] | null | undefined, line: number[][][] | null | undefined): void {
		if (bbox && (bbox.length !== 4 || !bbox.every(Number.isFinite))) throw new Refused(400, 'bbox must be [west, south, east, north].');
		if (line?.some((s) => s.length < 2)) throw new Refused(400, 'Every line segment needs at least two points.');
		if ((line ?? []).reduce((n, s) => n + s.length, 0) > 2000) throw new Refused(400, 'A line can have at most 2000 points.');
	}

	/** The size of the file, once it is this hike's to have; null when its line is not to be taken. */
	function fileFor(owner: string, id: string, stored: ServerHike | undefined, w: HikeWrite): number | null {
		const { fileId } = w.line!;
		if (stored?.line?.fileId === fileId) return stored.line.fileBytes;
		if (heldByAnother(owner, id, fileId)) {
			if (id === fileId) return null;
			throw new Refused(409, LINE_TAKEN);
		}
		const file = net.headBroken ? undefined : objects.get(key(owner, fileId));
		if (!file) return null;
		if (id !== fileId && wasTrimmed(owner, w)) return null;
		const other = hikeWith(owner, fileId);
		if (other && other.id !== id) giveUpLine(owner, other);
		const walked = routes.get(fileId);
		if (walked?.owner === owner && !walked.route.deleted) {
			walked.route = { ...walked.route, deleted: true, line: null, revision: next('routes') };
		}
		return file.size;
	}
	/** The hike made for a recording, when another takes its line: it stays, whatever is or is not written in it, without the line, and with its marks. */
	function giveUpLine(owner: string, made: ServerHike): void {
		hikes.set(made.id, { owner, hike: { ...made, line: null, figuresMark: null, revision: next('hikes') } });
	}
	const scrub = (h: ServerHike): ServerHike => ({
		...h, deleted: true, date: null, startedAt: null, finishedAt: null, notes: '', title: '', description: '', plan: null, summary: null, review: null,
		routeFirst: false, line: null, distanceM: null, ascentM: null, movingS: null, figuresMark: null, part: null
	});
	/** The part a write's line has, as it is kept: moved no later than now. */
	const partOf = (w: HikeWrite): Part | null => {
		const part = w.line?.part;
		if (!part) return null;
		return { from: instantOrNull(part.from), to: instantOrNull(part.to), movedAt: instant(new Date(Math.min(ms(part.movedAt), now())).toISOString()) };
	};
	/** How what a write says of a part stands to one that is kept. */
	const against = (said: Part | null, kept: Part): 'later' | 'same' | 'not taken' => {
		if (!said || ms(said.movedAt) < ms(kept.movedAt)) return 'not taken';
		if (ms(said.movedAt) > ms(kept.movedAt)) return 'later';
		return sameEnds(said, kept) ? 'same' : 'not taken';
	};
	/**
	 * What becomes of the line, its times and box, the part, the figures, and the hike's start and finish, which go together
	 * (HikeService.bundleOf): the write's are taken whatever its figures' mark, or as for a hike with no part, or those kept stay.
	 */
	function bundleOf(stored: ServerHike | undefined, w: HikeWrite): 'given' | 'as before' | 'stays' {
		const kept = stored?.part ?? null;
		if (!w.line) return kept ? 'stays' : 'as before';
		if (stored?.line && stored.line.fileId !== w.line.fileId) return 'given';
		const said = partOf(w);
		if (!kept) return said || !stored?.line ? 'given' : 'as before';
		const is = against(said, kept);
		if (is === 'not taken') return 'stays';
		return is === 'later' || !stored!.line ? 'given' : 'as before';
	}
	type Bundle = Pick<ServerHike, 'line' | 'part' | 'distanceM' | 'ascentM' | 'movingS' | 'figuresMark' | 'startedAt' | 'finishedAt'>;
	/** All of it as the write has it. */
	function bundle(w: HikeWrite, fileBytes: number): Bundle {
		const [l, part] = [w.line!, partOf(w)];
		return {
			line: {
				fileId: l.fileId, source: l.source, startedAt: instantOrNull(l.startedAt), endedAt: instantOrNull(l.endedAt), bbox: l.bbox ?? null, line: l.line ?? null, fileBytes, part
			},
			part, ...figuresOf(w).all, startedAt: instantOrNull(w.startedAt), finishedAt: instantOrNull(w.finishedAt)
		};
	}
	/** Neither end is wider than the other part's; an end that was never moved is the widest there is. */
	const narrower = (said: Part, kept: Part | null | undefined) =>
		(kept?.from == null || (said.from != null && !before(said.from, kept.from))) && (kept?.to == null || (said.to != null && !before(kept.to, said.to)));
	/**
	 * The write as it is when its line's file is to be given up by the hike made for the recording, which has a part of it
	 * (rule 14, HikeService.withGiversPart): with the narrower of the two parts, and all that is of it. When each was moved
	 * says nothing of which is wider, and is not asked.
	 * - Marks that the taking hike kept when it lost its line are asked first, with the move as the write has it: the write as it is.
	 * - (a) Its own part where that is no wider on either side, moved 1 ms after the giver's unless it was moved later still.
	 * - (c) Null where each is wider on one side: no line is taken, nor anything that goes with it, and the giver keeps its own.
	 *   So too for a wider part whose move is not before now, by a clock that is fast: no time given it would hold against its next sending.
	 * - (b) The giver's where that is no wider than the write's, or the write has none; moved 1 ms after the write's where that
	 *   is later than the giver's, or the same write sent again would count as the later word and widen the line.
	 */
	function withGiversPart(owner: string, id: string, stored: ServerHike | undefined, w: HikeWrite): HikeWrite | null {
		const giver = w.line && w.line.fileId !== id ? hikeWith(owner, w.line.fileId) : undefined;
		if (!giver?.part || giver.id !== giver.line!.fileId) return w;
		if (stored && bundleOf(stored, w) === 'stays') return w;
		const said = partOf(w);
		const moved = (at: number): Part['movedAt'] => instant(new Date(at).toISOString());
		if (said && narrower(said, giver.part)) {
			const part = { ...said, movedAt: moved(Math.max(ms(said.movedAt), ms(giver.part.movedAt) + 1)) };
			return { ...w, line: { ...w.line!, part } };
		}
		if (said && (!narrower(giver.part, said) || ms(w.line!.part!.movedAt) >= now())) return null;
		const { line, distanceM, ascentM, movingS, figuresMark, startedAt, finishedAt } = giver;
		const part = said && ms(said.movedAt) >= ms(giver.part.movedAt) ? { ...giver.part, movedAt: moved(ms(said.movedAt) + 1) } : giver.part;
		return { ...w, line: { ...line!, part }, distanceM, ascentM, movingS, figuresMark, startedAt, finishedAt } as HikeWrite;
	}
	/** A part moved on the hike made for the recording goes to the hike that has its line by now, unless it is wider or no later, even when the made one is deleted. */
	function trimHolder(owner: string, id: string, w: HikeWrite): void {
		const [said, holder] = [partOf(w), w.line?.fileId === id ? hikeWith(owner, id) : undefined];
		if (!said || !holder || holder.id === id) return;
		if ((holder.part && ms(said.movedAt) <= ms(holder.part.movedAt)) || !narrower(said, holder.part)) return;
		const touched = ms(holder.updatedAt) + 1;
		const updatedAt = touched > now() ? holder.updatedAt : instant(new Date(touched).toISOString());
		hikes.set(holder.id, { owner, hike: { ...holder, ...bundle(w, holder.line!.fileBytes), updatedAt, revision: next('hikes') } });
	}
	/** A part moved on the made hike while another has its line: it takes that and what is of it, and no line. */
	const takesOnlyPart = (owner: string, id: string, stored: ServerHike | undefined, w: HikeWrite) => {
		const said = partOf(w);
		return !stored?.line && said !== null && w.line!.fileId === id && hikeWith(owner, id) !== undefined && said.movedAt !== stored?.part?.movedAt;
	};
	/** The made hike has a part and no line, and this line is not of that part nor of a later one. */
	const wasTrimmed = (owner: string, w: HikeWrite) => {
		const row = hikes.get(w.line!.fileId);
		return row?.owner === owner && !row.hike.line && !!row.hike.part && against(partOf(w), row.hike.part) === 'not taken';
	};
	/** The write's line is not taken for that reason, as fileFor finds (HikeService.trimmedAway): the file is another's than the hike's own, and no hike has it. */
	const trimmedAway = (owner: string, id: string, stored: ServerHike | undefined, w: HikeWrite) => {
		const { fileId } = w.line!;
		return fileId !== stored?.line?.fileId && fileId !== id && !heldByAnother(owner, id, fileId) && wasTrimmed(owner, w);
	};
	/** It takes off the line the hike has: not when it names another, nor when it names none and knows of none. */
	const removesLineOf = (stored: ServerHike | undefined, w: HikeWrite) =>
		w.lineRemoved === true && stored?.line != null && ((w.removedFileId == null && w.knowsNoLine !== true) || w.removedFileId === stored.line.fileId);
	/** The hike has a line that the phone this comes from has not heard of (rule 12, Hike.unheardLine). */
	const unheardLine = (stored: ServerHike | undefined, w: HikeWrite) => stored?.line != null && w.knowsNoLine === true;
	const WIDTH = ['PRIVATE', 'FRIENDS', 'PUBLIC'];
	const wider = (a: ServerHike['visibility'], b: ServerHike['visibility']) => WIDTH.indexOf(a) > WIDTH.indexOf(b);
	const figuresOf = (w: HikeWrite) => {
		const any = w.distanceM != null || w.ascentM != null || w.movingS != null;
		return { any, all: { distanceM: w.distanceM ?? null, ascentM: w.ascentM ?? null, movingS: w.movingS ?? null, figuresMark: any ? (w.figuresMark ?? null) : null } };
	};
	/** Those sent with the removal of a line that is not the one the hike has are of that other. */
	const ofItsLine = (w: HikeWrite, line: ServerHike['line']) => (w.lineRemoved ? !line : !w.line || !line || line.fileId === w.line.fileId);

	/** Writes a hike as PUT /api/v2/hikes/{id} does, and gives what it answers. Throws what it refuses. */
	function putHike(owner: string, id: string, w: HikeWrite): ServerHike {
		if (net.figuresStay) w = { ...w, distanceM: null, ascentM: null, movingS: null };
		const row = hikes.get(id);
		if (row && row.owner !== owner) throw new Refused(409, 'This hike id is already in use.');
		const stored = row?.hike;
		checkHike(id, w, stored);
		let at = Math.min(ms(w.updatedAt), now());
		if (!w.deleted) trimHolder(owner, id, w);
		if (stored?.deleted) return stored;
		// The hiker deleted a hike with no line. This one has a recording, which would go with it.
		if (stored && w.deleted && unheardLine(stored, w)) return stored;
		// Where neither part is inside the other, nothing of the line or of what goes with it is taken.
		const given = w.deleted ? w : withGiversPart(owner, id, stored, w);
		w = given ?? w;
		if (stored && ms(stored.updatedAt) > at) {
			if (!w.deleted) return given ? olderWrite(owner, stored, w) : stored;
			at = ms(stored.updatedAt);
		}
		let fate = w.deleted ? 'as before' : given ? bundleOf(stored, w) : 'stays';
		const bytes = w.deleted || !w.line || fate === 'stays' ? null : fileFor(owner, id, stored, w);
		// Its line cannot be taken, and what it says of the hike may be of more than the part kept.
		const onlyPart = fate === 'given' && bytes === null && takesOnlyPart(owner, id, stored, w);
		// Refused because its file was trimmed, it is of more than that part, and so are the write's times and figures.
		if (fate === 'given' && bytes === null && !onlyPart) fate = stored?.part || trimmedAway(owner, id, stored, w) ? 'stays' : 'as before';
		const unheard = unheardLine(stored, w);
		const staysHidden = stored?.hideEnds === true && w.hideEnds === false && w.showEndsChosen !== true;
		let hike: ServerHike = {
			id, routeId: w.routeId ?? null, title: w.title ?? '', description: w.description ?? '', hideEnds: staysHidden || (w.hideEnds ?? stored?.hideEnds ?? false),
			date: w.date ?? null, notes: w.notes, visibility: unheard && wider(w.visibility, stored!.visibility) ? stored!.visibility : w.visibility, notesVisibility: 'PRIVATE',
			// Jackson writes an absent leg as null.
			plan: (w.plan ? { approach: w.plan.approach ?? null, main: w.plan.main ?? null, exit: w.plan.exit ?? null, reversed: w.plan.reversed } : null) as ServerHike['plan'],
			startedAt: fate === 'stays' ? (stored?.startedAt ?? null) : instantOrNull(w.startedAt), finishedAt: fate === 'stays' ? (stored?.finishedAt ?? null) : instantOrNull(w.finishedAt), updatedAt: instant(new Date(at).toISOString()), deleted: w.deleted,
			shareConfirmed: unheard ? stored!.shareConfirmed : (w.shareConfirmed ?? false), routeFirst: w.routeFirst ?? stored?.routeFirst ?? false, review: w.review ?? null,
			summary: (!staysHidden && w.summary) || (stored?.summary ?? null), mapPictureCurrent: false, revision: next('hikes'),
			line: stored?.line ?? null, part: stored?.part ?? null, distanceM: stored?.distanceM ?? null, ascentM: stored?.ascentM ?? null, movingS: stored?.movingS ?? null, figuresMark: stored?.figuresMark ?? null
		};
		if (w.deleted) hike = scrub(hike);
		else {
			const { any, all } = figuresOf(w);
			if (fate === 'given') hike = { ...hike, ...bundle(w, bytes ?? 0), ...(onlyPart && { line: null }) };
			else if (fate === 'as before') {
				if (bytes !== null) hike.line = bundle(w, bytes).line;
				else if (removesLineOf(stored, w)) hike = { ...hike, line: null, figuresMark: null };
				if (any && ofItsLine(w, hike.line) && mark(w.figuresMark) >= mark(hike.figuresMark)) hike = { ...hike, ...all };
			} else if (removesLineOf(stored, w)) hike = { ...hike, line: null, figuresMark: null };
		}
		return keep(owner, hike, stored);
	}
	/** Older than the stored copy: only a line it has not got, a part moved later, a line removed, and better figures count. */
	function olderWrite(owner: string, stored: ServerHike, w: HikeWrite): ServerHike {
		const { any, all } = figuresOf(w);
		const fate = bundleOf(stored, w);
		// Shared since with more people than this phone knew of: they are not to get a line its hiker never saw them given (rule 13).
		const sharedWider = wider(stored.visibility, w.visibility);
		const may = fate === 'given' && (stored.line ? stored.line.fileId === w.line!.fileId : !sharedWider && !heldByAnother(owner, stored.id, w.line!.fileId));
		const bytes = may ? fileFor(owner, stored.id, stored, w) : null;
		let hike: ServerHike;
		if (bytes !== null) {
			const { startedAt, finishedAt, ...given } = bundle(w, bytes);
			// The hike's own times are of the part, where there is one.
			hike = { ...stored, ...given, ...(given.part ? { startedAt, finishedAt } : {}), hideEnds: stored.hideEnds || (!stored.line && w.hideEnds === true) };
		} else if (fate === 'given' && takesOnlyPart(owner, stored.id, stored, w)) hike = { ...stored, ...bundle(w, 0), line: null };
		else if (w.lineRemoved) {
			if (!removesLineOf(stored, w)) return stored;
			hike = { ...stored, line: null, figuresMark: null };
		} else if ((fate === 'given' && (stored.part || trimmedAway(owner, stored.id, stored, w)) ? 'stays' : fate) !== 'stays' && any && ofItsLine(w, stored.line) && mark(w.figuresMark) > mark(stored.figuresMark)) hike = { ...stored, ...all };
		else return stored;
		return keep(owner, { ...hike, revision: next('hikes') }, stored);
	}
	function keep(owner: string, hike: ServerHike, before: ServerHike | undefined): ServerHike {
		hikes.set(hike.id, { owner, hike });
		if (hike.deleted) {
			for (const p of photos.values()) if (p.hikeId === hike.id) Object.assign(p, { deleted: true, ...(p.revision && { revision: next('photos') }) });
		}
		if (before?.line && before.line.fileId !== hike.line?.fileId) deleteUnused(owner, before.line.fileId);
		return hike;
	}

	function sign(owner: string, fileId: string, bytes: unknown): Response {
		if (typeof bytes !== 'number' || bytes < 1 || bytes > net.maxFile) throw new Refused(400, "Say how big the line's file is: at most 5 MB.");
		const used = [...liveHikes(owner).flatMap((h) => (h.line && h.line.fileId !== fileId ? [h.line.fileBytes] : [])),
			...[...routes.values()].flatMap((r) => (r.owner === owner && !r.route.deleted && r.route.id !== fileId ? [r.route.fileBytes] : []))];
		if (used.reduce((n, b) => n + b, 0) + bytes > net.quota) throw new Refused(409, QUOTA_FULL);
		signed.set(key(owner, fileId), bytes);
		return json({ url: `${R2}/${encodeURIComponent(key(owner, fileId))}`, headers: { 'Content-Type': 'application/gzip' }, expiresAt: '2099-01-01T00:00:00Z' });
	}
	const download = (owner: string, fileId: string) => json({ url: `${R2}/${encodeURIComponent(key(owner, fileId))}`, headers: {}, expiresAt: '2099-01-01T00:00:00Z' });
	/** A limit on the person, met once their address is known to be confirmed. */
	const countUpload = (owner: string) => {
		const lately = (asked.get(owner) ?? []).filter((at) => at > Date.now() - HOUR);
		if (lately.length >= net.uploadsAnHour) throw new Refused(429, 'Too many tries. Wait a little and try again.');
		asked.set(owner, [...lately, Date.now()]);
	};
	const verify = () => { if (!net.verified) throw new Refused(403, 'Verify your email address first: open the link we emailed you, or ask for a new one on the Account page.'); };

	/** Writes a route to follow as PUT /api/v2/routes/{id} does. */
	function putRoute(owner: string, id: string, w: RouteWrite): ServerRoute {
		if ([w.name, w.source, w.addedAt, w.distanceM, w.updatedAt].some((x) => x == null)) throw new Refused(400, 'name, source, addedAt, distanceM and updatedAt are required.');
		if (w.name.length > 120) throw new Refused(400, "A route's name can be at most 120 characters.");
		for (const [n, most, whole] of [[w.distanceM, 5_000_000, false], [w.ascentM, 100_000, true], [w.terrain, 10_000, true]] as const) {
			if (n != null && !(n >= 0 && n <= most && (!whole || Number.isInteger(n)))) throw new Refused(400, 'A figure is out of range.');
		}
		checkLine(w.bbox, w.line);
		const row = routes.get(id);
		if (row && row.owner !== owner) throw new Refused(409, 'This route id is already in use.');
		if (!row && !w.deleted && hikeWith(owner, id)) throw new Refused(409, 'A hike has that line.');
		const stored = row?.route;
		if (net.figuresStay && stored) w = { ...w, distanceM: stored.distanceM, ascentM: stored.ascentM, terrain: stored.terrain };
		let at = Math.min(ms(w.updatedAt), now());
		if (stored && (stored.deleted || (!w.deleted && ms(stored.updatedAt) > at))) return stored;
		if (stored) at = Math.max(at, ms(stored.updatedAt));
		const file = objects.get(key(owner, id));
		if (!w.deleted && !file) throw new Refused(409, "Upload the route's file first.");
		if (!w.deleted && file!.size > MAX_FILE_BYTES) {
			deleteUnused(owner, id);
			throw new Refused(400, "A route's file can be at most 5 MB.");
		}
		const route: ServerRoute = {
			id, name: w.name, source: w.source, addedAt: instant(new Date(Math.min(ms(w.addedAt), now())).toISOString()), distanceM: w.distanceM, ascentM: w.ascentM ?? null, bbox: w.bbox ?? null,
			line: w.deleted ? null : (w.line ?? null), terrain: w.deleted ? null : (w.terrain ?? null), fileBytes: w.deleted ? 0 : file!.size,
			updatedAt: instant(new Date(at).toISOString()), deleted: w.deleted, revision: next('routes')
		};
		routes.set(id, { owner, route });
		if (w.deleted) deleteUnused(owner, id);
		return route;
	}

	function changes<T extends { revision: number }>(all: T[], url: URL) {
		const since = Number(url.searchParams.get('since') ?? 0);
		const mine = all.filter((x) => x.revision > since).sort((x, y) => x.revision - y.revision);
		const page = mine.slice(0, pageSize);
		return { page, next: page.at(-1)?.revision ?? since, hasMore: mine.length > page.length };
	}

	async function storage(req: Request, pathname: string): Promise<Response> {
		if (net.r2Down) throw new TypeError('Failed to fetch');
		const k = decodeURIComponent(pathname.slice(1));
		const id = k.split('/')[2].replace('.json.gz', '');
		if (req.method === 'PUT') {
			log.push(`r2put:${id}`);
			if (net.r2Put !== 200) return new Response('no', { status: net.r2Put });
			const blob = await req.blob();
			if (blob.size !== signed.get(k) || req.headers.get('content-type') !== 'application/gzip') return new Response('SignatureDoesNotMatch', { status: 403 });
			objects.set(k, blob);
			return new Response(null, { status: 200 });
		}
		log.push(`r2get:${id}`);
		if (net.r2Get !== 200 || !objects.has(k)) return new Response('no', { status: net.r2Get === 200 ? 404 : net.r2Get });
		return new Response(objects.get(k));
	}

	async function answer(req: Request, url: URL, user: string): Promise<Response> {
		const p = url.pathname;
		const { method } = req;
		const at = (pattern: RegExp, m: string) => (method === m ? p.match(pattern) : null);
		let m: RegExpMatchArray | null;

		if ((m = at(/^\/api\/v2\/hikes\/([^/]+)$/, 'PUT'))) {
			const body = (await req.json()) as HikeWrite;
			hikePuts.push({ user, id: m[1], body });
			log.push(`hike:${m[1]}`);
			if (fail.has(m[1])) throw new Refused(net.failWith, 'Internal Server Error');
			return json(putHike(user, m[1], body));
		}
		if (p === '/api/v2/hikes' && method === 'GET') {
			hikeGets.push({ user, since: Number(url.searchParams.get('since') ?? 0) });
			log.push('hikes:get');
			if (net.hikePullBroken) throw new Refused(500, 'Broken');
			const { page, ...more } = changes([...hikes.values()].filter((r) => r.owner === user).map((r) => r.hike), url);
			return json({ hikes: page, ...more });
		}
		if ((m = at(/^\/api\/v2\/hikes\/([^/]+)\/line\/upload$/, 'POST'))) {
			const { bytes, fileId } = await req.json();
			log.push(`upload:${fileId}`);
			verify();
			countUpload(user);
			if (heldByAnother(user, m[1], fileId)) throw new Refused(409, LINE_TAKEN);
			return sign(user, fileId, bytes);
		}
		if ((m = at(/^\/api\/v2\/hikes\/([^/]+)\/line\/file$/, 'GET'))) {
			log.push(`file:${m[1]}`);
			if (net.lineFile !== 200) throw new Refused(net.lineFile, 'Not now');
			const row = hikes.get(m[1]);
			if (row?.owner !== user || !row.hike.line) throw new Refused(404, 'Not found');
			return download(user, row.hike.line.fileId);
		}

		if ((m = at(/^\/api\/v2\/routes\/([^/]+)$/, 'PUT'))) {
			const body = (await req.json()) as RouteWrite;
			routePuts.push({ user, id: m[1], body });
			log.push(`route:${m[1]}`);
			if (fail.has(m[1])) throw new Refused(500, 'Internal Server Error');
			if (garble.has(m[1])) return json({});
			return json(putRoute(user, m[1], body));
		}
		if (p === '/api/v2/routes' && method === 'GET') {
			log.push('routes:get');
			routeGets.push({ user, since: Number(url.searchParams.get('since') ?? 0) });
			if (net.routePullBroken) throw new Refused(500, 'Broken');
			const { page, ...more } = changes([...routes.values()].filter((r) => r.owner === user).map((r) => r.route), url);
			return json({ routes: page, ...more });
		}
		if ((m = at(/^\/api\/v2\/routes\/([^/]+)\/upload$/, 'POST'))) {
			log.push(`route-upload:${m[1]}`);
			verify();
			countUpload(user);
			const row = routes.get(m[1]);
			if (row && (row.owner !== user || row.route.deleted)) throw new Refused(409, 'This route id is already in use.');
			if (hikeWith(user, m[1])) throw new Refused(409, 'A hike has that line.');
			return sign(user, m[1], (await req.json()).bytes);
		}
		if ((m = at(/^\/api\/v2\/routes\/([^/]+)\/file$/, 'GET'))) {
			log.push(`route-file:${m[1]}`);
			const row = routes.get(m[1]);
			if (row?.owner !== user || row.route.deleted) throw new Refused(404, 'Not found');
			return download(user, m[1]);
		}
		if (/^\/api\/v1\/(hikes(\/[^/]+)?|tracks.*)$/.test(p)) {
			oldCalls.push(`${method} ${p}`);
			throw new Refused(410, 'This version of the app can no longer sync. Update the app.');
		}

		if ((m = at(/^\/api\/v1\/reports\/([^/]+)\/confirmation$/, 'PUT'))) {
			const body = await req.json();
			confirms.push({ user, reportId: m[1], answer: body.answer });
			log.push(`confirm:${m[1]}`);
			if (m[1] === 'held') throw new Refused(404, 'No such report.');
			if (m[1] === 'inactive') throw new Refused(409, 'This report is no longer active.');
			return json({ id: m[1] });
		}
		if ((m = at(/^\/api\/v1\/reports\/([^/]+)$/, 'PUT'))) {
			const body = await req.json();
			reportPuts.push({ user, id: m[1], body });
			log.push(`report:${m[1]}`);
			if (body.routeId === 'bad') throw new Refused(400, 'That route does not exist.');
			if (body.routeId === 'taken') throw new Refused(409, 'This report id is already in use.');
			if (body.hikeId && !hikes.has(body.hikeId)) throw new Refused(400, 'That hike does not exist.');
			return json({ id: m[1], ...body, held: true });
		}
		// Photos and visits only as far as a run's order and their hike go: their own tests cover the rest.
		if ((m = at(/^\/api\/v1\/photos\/([^/]+)\/upload$/, 'POST'))) {
			log.push(`photo-upload:${m[1]}`);
			if (!net.photoStorage) throw new Refused(503, 'Storage is down');
			return json({ full: { url: `${BASE}/photo-file`, headers: {} }, thumb: { url: `${BASE}/photo-file`, headers: {} } });
		}
		if ((m = at(/^\/api\/v1\/photos\/([^/]+)$/, 'PUT'))) {
			const w = await req.json();
			log.push(`photo:${m[1]}`);
			if (w.hikeId && !hikes.has(w.hikeId)) throw new Refused(409, 'Add the hike first.');
			const stored = photos.get(m[1]);
			const { owner: _o, ...has } = stored ?? {};
			if (stored?.revision && (stored.deleted || (!w.deleted && ms(stored.updatedAt!) > ms(w.updatedAt)))) return json(has);
			if (stored?.revision && !w.deleted && stored.hikeId !== (w.hikeId ?? null)) throw new Refused(400, 'A photo stays with its hike.');
			if (w.hikeId && !w.deleted && hikes.get(w.hikeId)?.hike.deleted) throw new Refused(409, 'That hike has been deleted.');
			const photo = { ...w, id: m[1], hikeId: w.hikeId ?? null, deleted: w.deleted === true, revision: next('photos') };
			photos.set(m[1], { ...photo, owner: user });
			return json(photo);
		}
		if (p === '/api/v1/photos' && method === 'GET') {
			log.push('photos:get');
			if (net.photosBroken) return json({});
			const { page, ...more } = changes([...photos.values()].flatMap(({ owner, ...x }) => (owner === user && x.revision ? [{ ...x, revision: x.revision }] : [])), url);
			return json({ photos: page, ...more });
		}
		if ((m = at(/^\/api\/v1\/visits\/([^/]+)$/, 'PUT'))) {
			log.push(`visit:${m[1]}`);
			if (net.visitsBroken) throw new Refused(500, 'Broken');
			const w = await req.json();
			return json({ id: m[1], landmarkId: w.landmarkId, hikeId: null, visitedOn: w.visitedOn ?? null, description: w.description ?? '',
				visibility: w.visibility ?? 'FRIENDS', updatedAt: w.updatedAt, deleted: w.deleted, revision: 1 });
		}
		if (p === '/api/v1/visits' && method === 'GET') {
			log.push('visits:get');
			return json({ visits: [], next: Number(url.searchParams.get('since') ?? 0), hasMore: false });
		}
		if (p.startsWith('/api/v1/route-notes')) {
			if (method === 'GET') return json({ notes: [], next: 0, hasMore: false });
			log.push('notes');
		}
		throw new Refused(404, 'Not found');
	}

	const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = input instanceof Request ? input : new Request(input, init);
		if (net.down) throw new TypeError('Failed to fetch');
		const url = new URL(req.url);
		if (url.origin === R2) return storage(req, url.pathname);
		const p = url.pathname;
		if (p === '/photo-file') return new Response(null, { status: 200 });
		if (p === '/api/v1/auth/login') {
			const k = String((await req.json()).email)[0];
			return json({ accessToken: `tok-${k}`, accessExpiresAt: new Date(Date.now() + 24 * 3600_000).toISOString(), refreshToken: `r-${k}` });
		}
		if (p === '/api/v1/auth/logout') return new Response(null, { status: 204 });
		const user = USERS[(req.headers.get('Authorization') ?? '').replace('Bearer tok-', '')];
		if (!user) return json({ detail: 'Sign in again.' }, 401);
		if (p === '/api/v1/me') return json({ ...user, role: 'USER' });
		if (gate) { held.count++; await gate; }
		if (net.gone.some((g) => p.startsWith(g))) return json({ detail: 'Gone.' }, 410);
		try {
			return await answer(req, url, user.id);
		} catch (e) {
			if (e instanceof Refused) return json({ status: e.status, detail: e.detail }, e.status);
			throw e;
		}
	}) as typeof globalThis.fetch;

	return {
		fetch, hikes, routes, objects, log, hikePuts, hikeGets, routeGets, routePuts, reportPuts, confirms, oldCalls, refuse, fail, garble, net, held, key,
		photos, putHike, putRoute,
		/** The hike as the account has it. */
		hike: (id: string) => hikes.get(id)?.hike,
		route: (id: string) => routes.get(id)?.route,
		/**
		 * What a friend who opens the hike is given of it, by SharedHikeService and HikeAccess; null where they may not. Whom
		 * the hike is shared with is all that decides on its line. Hidden ends are not cut here: the line is given whole.
		 */
		friendSees: (id: string) => {
			const h = hikes.get(id)?.hike;
			if (!h || h.deleted || h.visibility === 'PRIVATE' || !(h.finishedAt ?? (h.startedAt === null && h.shareConfirmed))) return null;
			return { title: h.title, line: h.line?.line ?? null, distanceM: h.line ? h.distanceM : null };
		},
		/** Puts a line's file in storage, as another phone would have. */
		putFile: (owner: string, fileId: string, file: Blob) => { objects.set(key(owner, fileId), file); },
		setPageSize: (n: number) => { pageSize = n; },
		/** Holds every request until what is returned is called. */
		hold() { let open!: () => void; gate = new Promise((r) => { open = () => { gate = null; r(); }; }); return open; }
	};
}
export type FakeAccount = ReturnType<typeof fakeAccount>;
