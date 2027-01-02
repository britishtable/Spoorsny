import { derived, get, writable, type Readable } from 'svelte/store';
import { publicApi, session } from '$lib/account/session';
import { currentRegion, groupOf, REGIONS } from '$lib/map/region';
import { withThe } from '$lib/seo/seo';
import { trackState } from '$lib/track/recorder';
import { chooseFreeRegion, freshPremium, isPremium, premiumAnswer, refreshPremium } from './entitlement';

/**
 * Which downloaded maps Premium covers. Without Premium one region (one group: both Drakensberg halves are
 * one) is kept on the phone; the others work for 7 days after it ends and are then paused, never deleted.
 *
 * The phone keeps one decision of which maps are paused, and everything reads that. It is made anew only from a
 * fresh answer of the server about the account signed in, and never while a recording runs: an answer heard then
 * waits until the hike is saved. Signing out, or a sign-in that ends by itself, leaves it as it is.
 *
 * A phone that is signed out is limited only in what it may download next, and only once the server has said so
 * since the sign-out. With no answer heard there is no limit.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long every map goes on working after Premium ends. */
export const STAY_MS = 7 * DAY_MS;
/** How long a free map is kept before another may be chosen, signed out. Signed in, the server says. */
export const CHANGE_AFTER_MS = 30 * DAY_MS;
const ASK_AGAIN_MS = 60_000;
export const DECISION_KEY = 'spoorsny.region-limit';

export interface Decision {
	/** Groups whose maps stay on the phone but are not used. */
	pausedGroups: string[];
	/** When the map of each group beyond the free one pauses, or did (ISO). */
	dates: Record<string, string>;
	/** When Premium ended, as first heard for this lapse; null when it never was, or the server had no date. */
	endedAt: string | null;
	/** The 7 days are over and no free map was ever chosen: nothing is paused until this is answered. */
	askWhichToKeep: boolean;
	freeGroup: string | null;
	/** From when the free map may be changed (ISO). */
	changeFrom: string | null;
}

/** What the server just said of an account. `replaces`: the free map the hiker has given up, with this very answer, for `freeGroup`. */
export interface FreshAnswer {
	owner: string;
	limit: boolean;
	premium: boolean;
	endedAt: string | null;
	freeGroup: string | null;
	changeFrom: string | null;
	replaces?: string | null;
}

const iso = (ms: number) => new Date(ms).toISOString();

/** The decision a fresh answer leads to. `now` is the server's clock where the answer carries it. */
export function decide(previous: Decision | null, fresh: FreshAnswer, now: number, downloadedGroups: string[]): Decision {
	const groups = [...new Set(downloadedGroups)];
	const base: Decision = {
		pausedGroups: [], dates: {}, endedAt: null, askWhichToKeep: false,
		freeGroup: fresh.freeGroup ?? previous?.freeGroup ?? null,
		changeFrom: fresh.freeGroup !== null ? fresh.changeFrom : (previous?.changeFrom ?? null)
	};
	if (!fresh.limit || fresh.premium) return base;
	if (base.freeGroup === null && groups.length === 1) base.freeGroup = groups[0];
	const beyond = groups.filter((g) => g !== base.freeGroup);

	// The date first heard for a lapse stands until Premium is back, wherever the server's has moved.
	const ended = fresh.endedAt === null ? NaN : Date.parse(fresh.endedAt);
	base.endedAt = previous?.endedAt ?? (Number.isFinite(ended) ? fresh.endedAt : null);
	const news = previous?.endedAt == null && !Object.keys(previous?.dates ?? {}).length;
	// 7 days from the end of Premium where that is news, else from today: ended long ago, no date, or a map that
	// only now is beyond the free one.
	const first = news && ended + STAY_MS > now ? ended + STAY_MS : now + STAY_MS;
	const dates: Record<string, number> = {};
	for (const g of beyond) {
		const told = previous?.dates[g];
		if (told) dates[g] = Date.parse(told);
		else if (g !== fresh.replaces) dates[g] = first;
	}
	// The hiker was told that the old free map pauses: now, or with the others where their days are running.
	const old = fresh.replaces;
	if (old != null && beyond.includes(old) && !(old in dates)) dates[old] = Math.max(now, ...Object.values(dates));

	base.dates = Object.fromEntries(Object.entries(dates).map(([g, t]) => [g, iso(t)]));
	const over = beyond.filter((g) => now >= dates[g]);
	if (base.freeGroup !== null) base.pausedGroups = over;
	else base.askWhichToKeep = beyond.length > 0 && over.length === beyond.length;
	return base;
}

export interface LimitState {
	/** The server has the limit on for this account, or for a phone that is signed out. */
	limit: boolean;
	premium: boolean;
	freeGroup: string | null;
	pausedGroups: string[];
	/** Groups with a map on the phone. */
	groupsOnPhone: string[];
}

/** Whether a region of this group may be downloaded or updated, or the sheet about Premium opens instead. */
export function mayDownload(group: string, s: LimitState): 'yes' | 'sheet' {
	if (!s.limit || s.premium || group === s.freeGroup) return 'yes';
	// Nothing to choose between yet: the first region becomes the free one.
	if (s.freeGroup === null && s.groupsOnPhone.every((g) => g === group)) return 'yes';
	// A map that still works can still be updated.
	return s.groupsOnPhone.includes(group) && !s.pausedGroups.includes(group) ? 'yes' : 'sheet';
}

/** The group a region counts in, by its id. */
export function groupOfId(regionId: string): string {
	const region = REGIONS.find((r) => r.id === regionId);
	return region ? groupOf(region) : regionId;
}

/**
 * A group as it is named in a sentence: "Cape Town", "the Cederberg". Regions counted as one go by the name they
 * share ("the Drakensberg"), or else by all of theirs ("the Wild Coast and Pondoland").
 */
export function groupName(group: string): string {
	const names = REGIONS.filter((r) => groupOf(r) === group).map((r) => r.label);
	const shared = group.replace(/-/g, ' ').replace(/\b./g, (c) => c.toUpperCase());
	if (!names.length) return shared;
	if (names.length === 1) return withThe(names[0]);
	if (names.every((n) => n.includes(shared))) return withThe(names[0]).startsWith('the ') ? `the ${shared}` : shared;
	return names.map(withThe).join(' and ');
}

function read(): Decision | null {
	try {
		const v = JSON.parse(localStorage.getItem(DECISION_KEY) ?? 'null');
		const text = (x: unknown) => x === null || typeof x === 'string';
		const date = (x: unknown) => x === null || (typeof x === 'string' && Number.isFinite(Date.parse(x)));
		const ok = v && typeof v.askWhichToKeep === 'boolean'
			&& Array.isArray(v.pausedGroups) && v.pausedGroups.every((g: unknown) => typeof g === 'string')
			&& v.dates && typeof v.dates === 'object' && Object.values(v.dates).every((x) => x !== null && date(x))
			&& text(v.freeGroup) && date(v.endedAt) && date(v.changeFrom);
		return ok ? v : null;
	} catch {
		return null;
	}
}

const decision = writable<Decision | null>(read());
function write(d: Decision): void {
	try { localStorage.setItem(DECISION_KEY, JSON.stringify(d)); } catch { /* it lasts until the app closes */ }
	decision.set(d);
}

/** Whether the limit is on for this phone signed out, as heard since it last was signed in; null before that. */
const mode = writable<boolean | null>(null);

/** Groups with a map on the phone; null until the phone has been searched. */
const onPhone = writable<string[] | null>(null);

export const pausedGroups: Readable<string[]> = derived(decision, (d) => d?.pausedGroups ?? []);
export const isPaused = (regionId: string): boolean => get(pausedGroups).includes(groupOfId(regionId));

/** What the screens say about the limit. Every date is ISO. */
export interface RegionLimitView extends LimitState {
	/** From when another free map may be chosen; null when it may be now. */
	changeFrom: string | null;
	/** "Premium ended on": null when it never was. */
	endedAt: string | null;
	/** "These maps stay on this phone until": the first date of a map that still works, or null. */
	stayUntil: string | null;
	askWhichToKeep: boolean;
	/** The group to offer first when asking which to keep: the one the map was last on, if it is on the phone. */
	suggestedGroup: string | null;
}

export const regionLimit: Readable<RegionLimitView> = derived(
	[decision, mode, onPhone, session, premiumAnswer, isPremium, currentRegion],
	([$d, $mode, $onPhone, $session, $answer, $premium, $region]) => {
		const groupsOnPhone = $onPhone ?? [];
		const pausedGroups = $d?.pausedGroups ?? [];
		// Signed out nothing is going to pause, and nothing is asked. The only map there is counts as the free one.
		const next = $session && $d ? Object.keys($d.dates).filter((g) => !pausedGroups.includes(g)).map((g) => $d.dates[g]).sort()[0] : null;
		const only = !$session && groupsOnPhone.length === 1 ? groupsOnPhone[0] : null;
		const mine = $answer?.freeRegionGroup != null;
		const changeFrom = (mine ? $answer.freeRegionChangeFrom : $d?.changeFrom) ?? null;
		return {
			// An account that was never heard from has no limit, nor a phone signed out that has not been told of one.
			limit: $session ? $answer?.regionLimit === true : $mode === true,
			premium: $premium,
			freeGroup: (mine ? $answer.freeRegionGroup : $d?.freeGroup) ?? only,
			pausedGroups,
			groupsOnPhone,
			changeFrom: changeFrom !== null && Date.parse(changeFrom) > Date.now() ? changeFrom : null,
			endedAt: $d?.endedAt ?? null,
			stayUntil: next ?? null,
			askWhichToKeep: $session !== null && ($d?.askWhichToKeep ?? false),
			suggestedGroup: groupsOnPhone.includes(groupOf($region)) ? groupOf($region) : (groupsOnPhone[0] ?? null)
		};
	}
);

/** mayDownload for a region, by what the phone knows now. */
export const mayDownloadRegion = (regionId: string): 'yes' | 'sheet' => mayDownload(groupOfId(regionId), get(regionLimit));

/**
 * The same, asking the server first where its answer could change it: Premium bought on the website a minute ago,
 * or a free map chosen on another phone. With no answer, what the phone knows stands.
 */
export async function askMayDownload(regionId: string): Promise<'yes' | 'sheet'> {
	const s = get(regionLimit);
	if (s.limit && !s.premium && (s.freeGroup === null || mayDownloadRegion(regionId) === 'sheet')) await (get(session) ? refreshPremium() : askMode());
	return mayDownloadRegion(regionId);
}

/** An answer not yet decided on, with the time it was true: the decision may have to wait for a recording. */
let pending: { fresh: FreshAnswer; now: number } | null = null;

function take(fresh: FreshAnswer, now: number): void {
	pending = { fresh, now };
	settle();
}

/** Decides on the answer that waits, if this is a moment when the maps may change. */
function settle(): void {
	if (!pending) return;
	const { fresh, now } = pending;
	if ((get(session)?.id ?? null) !== fresh.owner) { pending = null; return; }
	const groups = get(onPhone);
	const track = get(trackState);
	// Not searched yet, or not known to be idle, is not "nothing there".
	if (groups === null || track.recording || track.ready === false) return;
	const previous = get(decision);
	const next = decide(previous, fresh, now, groups);
	// Paused with points still on the recorder, the hike is not over: no map is taken from it.
	if (track.points.length && next.pausedGroups.some((g) => !previous?.pausedGroups.includes(g))) return;
	pending = null;
	write(next);
	// The account has no free map and this phone has one: it becomes the account's, unless another phone was first.
	if (fresh.limit && !fresh.premium && fresh.freeGroup === null && next.freeGroup !== null) {
		void chooseFreeRegion(next.freeGroup);
	}
}

let askedAt = -Infinity;
/** Counts what makes an answer on its way out of date: asking again, or someone signing in. */
let asking = 0;
/** Asks whether the limit is on for a phone that is signed out. With no answer, what was heard since the sign-out stands. */
async function askMode(): Promise<void> {
	const client = publicApi();
	if (!client) return;
	const mine = ++asking;
	askedAt = Date.now();
	try {
		const { data, response } = await client.GET('/api/v1/premium/mode');
		if (mine === asking && !get(session) && response.ok && typeof data?.limit === 'boolean') mode.set(data.limit);
	} catch { /* no signal */ }
}

export type FreeChoice =
	| { result: 'ok' }
	/** Another was chosen under 30 days ago, perhaps on another phone: `freeGroup` is the free map until `changeFrom`. */
	| { result: 'refused'; freeGroup: string | null; changeFrom: string | null }
	/** No answer from the server: nothing has changed. */
	| { result: 'failed' };

let choosing: { group: string; replaces: string | null } | null = null;

/**
 * Makes a group the free map, by the hiker's own tap. The one before it is paused at once, or after the 7 days
 * where they are running, or once a recording is saved. Signed out, it is only noted, and no map is paused for it.
 * Downloads nothing.
 */
export async function makeFreeGroup(group: string): Promise<FreeChoice> {
	const refused = (): FreeChoice => {
		const { freeGroup, changeFrom } = get(regionLimit);
		return { result: 'refused', freeGroup, changeFrom };
	};
	if (get(session)) {
		choosing = { group, replaces: get(regionLimit).freeGroup };
		try {
			const said = await chooseFreeRegion(group);
			return said === 'refused' ? refused() : { result: said };
		} finally {
			choosing = null;
		}
	}
	const before = get(regionLimit);
	if (before.freeGroup !== null && before.freeGroup !== group && before.changeFrom !== null) return refused();
	keepChoice(group);
	return { result: 'ok' };
}

/** The phone's own note of its free map. It says nothing of which maps are paused. */
function keepChoice(group: string): void {
	const d = get(decision) ?? { pausedGroups: [], dates: {}, endedAt: null, askWhichToKeep: false, freeGroup: null, changeFrom: null };
	if (d.freeGroup === group && d.changeFrom !== null) return;
	write({ ...d, freeGroup: group, changeFrom: iso(Date.now() + CHANGE_AFTER_MS), askWhichToKeep: false });
}

/**
 * The answer to "which map do you want to keep?", asked once. null, for a question closed without one, keeps the
 * suggested map. With no signal the answer is kept on the phone and the others pause at the next fresh answer.
 */
export async function answerWhichToKeep(group: string | null): Promise<void> {
	const s = get(regionLimit);
	const keep = group !== null && s.groupsOnPhone.includes(group) ? group : s.suggestedGroup;
	if (!s.askWhichToKeep || keep === null) return;
	keepChoice(keep);
	await refreshPremium();
}

/** A region has been downloaded: with the limit on and no free map, its group becomes the free one. */
export async function downloadedRegion(regionId: string): Promise<void> {
	const group = groupOfId(regionId);
	const s = get(regionLimit);
	if (!s.limit || s.premium) return;
	if (get(session)) { if (s.freeGroup === null) await chooseFreeRegion(group); }
	else if (!get(decision)?.freeGroup && s.freeGroup === group) keepChoice(group);
}

/** The hiker deleted a region: with no map of its group left, there is nothing to be paused if it is downloaded again. */
export function deletedRegion(regionId: string): void {
	const group = groupOfId(regionId);
	const d = get(decision);
	if (!d || !(group in d.dates) || get(onPhone)?.includes(group) !== false) return;
	const { [group]: _gone, ...dates } = d.dates;
	write({ ...d, dates, pausedGroups: d.pausedGroups.filter((g) => g !== group) });
}

let disconnect: (() => void) | null = null;

/** Given by region-packs once the app has file access: the website, with no downloads, never decides anything. */
export function connectRegionLimit(groups: Readable<string[] | null>): () => void {
	disconnect?.();
	pending = null;
	decision.set(read());
	let searched = false;
	let signedIn = get(session) !== null;
	const stops = [
		groups.subscribe((g) => {
			onPhone.set(g);
			if (g === null) return;
			if (!searched) {
				searched = true;
				if (!get(session)) void askMode();
			}
			settle();
		}),
		freshPremium.subscribe((f) => {
			if (!f) return;
			const a = f.answer;
			const asOf = Date.parse(a.asOf);
			const freeGroup = a.freeRegionGroup ?? null;
			take({
				owner: f.userId, limit: a.regionLimit === true, premium: a.premium, endedAt: a.endedAt ?? null, freeGroup,
				changeFrom: a.freeRegionChangeFrom ?? null, replaces: choosing?.group === freeGroup ? choosing.replaces : null
			}, Number.isFinite(asOf) ? asOf : f.heardAt);
		}),
		trackState.subscribe(settle),
		session.subscribe((u) => {
			const was = signedIn;
			signedIn = u !== null;
			if (signedIn) { asking++; mode.set(null); }
			else if (was) void askMode();
		})
	];
	const onVisible = () => {
		if (document.visibilityState === 'visible' && !get(session) && Date.now() - askedAt >= ASK_AGAIN_MS) void askMode();
	};
	document.addEventListener('visibilitychange', onVisible);
	disconnect = () => {
		for (const stop of stops) stop();
		document.removeEventListener('visibilitychange', onVisible);
		disconnect = null;
	};
	return disconnect;
}
