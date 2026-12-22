import { writable, type Readable } from 'svelte/store';
import bundled from '../../../static/notices.json';

/**
 * Closures and notices that change faster than the app does. The site publishes notices.json
 * (app/static/notices.json, at https://spoorsny.app/notices.json); the app reads it when it has
 * signal, keeps the last good copy on the phone for when it hasn't, and carries the copy it was
 * built with for a first start with no signal. So a closure published today reaches phones
 * without a Play release.
 *
 * Every notice is in its source's words, with its source and the day it was checked. A notice is
 * only as good as its date, so one that is undated or more than three months old, or that the file
 * marks so, says it may have changed (the owner's rule for closures, 2026-12-21).
 *
 * - closed, restricted, advice: the managing body's notice. Only closed marks a route's row in lists.
 * - guide: the guide's own dated (or undated) note, which its write-up may still word as "currently".
 * - report: another written source's note of a closure or condition.
 * An app older than a kind leaves that notice out and keeps the rest.
 */
export type NoticeKind = 'closed' | 'restricted' | 'advice' | 'guide' | 'report';
export interface Notice {
	id: string;
	kind: NoticeKind;
	/** The routes it applies to. */
	routeIds: string[];
	text: string;
	/** Who says so: the managing body, e.g. "SANParks Table Mountain National Park". */
	source: string;
	sourceUrl?: string;
	/** First and last day it applies (YYYY-MM-DD); no last day: until further notice. */
	from: string;
	until: string | null;
	/** When it was last checked against its source (YYYY-MM-DD). */
	checked: string;
	/** The page it was read on, for the link: "Cederberg Visitor Update, December 2026 - CapeNature". */
	sourceTitle?: string;
	/** The notice's own date at the precision it gives (YYYY, YYYY-MM or YYYY-MM-DD); null: undated. Absent: `from`. */
	date?: string | null;
	/** The last day the notice expects it to apply, when it gives one but no later notice confirms it (YYYY-MM-DD). */
	expectedUntil?: string;
	/** The notice may have changed whatever its date: its expected end has passed with no later word. */
	mayHaveChanged?: boolean;
}
export interface NoticesFile { version: 1; updatedAt: string; notices: Notice[] }

export const NOTICES_URL = 'https://spoorsny.app/notices.json';
const KEY = 'spoorsny.notices';
const KINDS: NoticeKind[] = ['closed', 'restricted', 'advice', 'guide', 'report'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const NOTICE_DATE = /^\d{4}(-\d{2}(-\d{2})?)?$/;

const isNotice = (n: unknown): n is Notice => {
	const x = n as Partial<Notice> | null;
	return !!x && typeof x.id === 'string' && KINDS.includes(x.kind as NoticeKind) &&
		Array.isArray(x.routeIds) && x.routeIds.every((r) => typeof r === 'string') &&
		typeof x.text === 'string' && x.text.trim() !== '' && typeof x.source === 'string' && x.source.trim() !== '' &&
		typeof x.from === 'string' && DAY.test(x.from) && (x.until === null || (typeof x.until === 'string' && DAY.test(x.until))) &&
		typeof x.checked === 'string' && DAY.test(x.checked) &&
		(x.sourceUrl === undefined || (typeof x.sourceUrl === 'string' && /^https:\/\//.test(x.sourceUrl))) &&
		(x.sourceTitle === undefined || (typeof x.sourceTitle === 'string' && x.sourceTitle.trim() !== '')) &&
		(x.date === undefined || x.date === null || (typeof x.date === 'string' && NOTICE_DATE.test(x.date))) &&
		(x.expectedUntil === undefined || (typeof x.expectedUntil === 'string' && DAY.test(x.expectedUntil))) &&
		(x.mayHaveChanged === undefined || typeof x.mayHaveChanged === 'boolean');
};

/** The file if `v` is one; a notice that is not whole is left out, the rest kept. */
export function parseNotices(v: unknown): NoticesFile | null {
	const f = v as Partial<NoticesFile> | null;
	if (!f || f.version !== 1 || typeof f.updatedAt !== 'string' || Number.isNaN(Date.parse(f.updatedAt)) || !Array.isArray(f.notices)) {
		return null;
	}
	return { version: 1, updatedAt: f.updatedAt, notices: f.notices.filter(isNotice) };
}

const ORDER: NoticeKind[] = ['closed', 'restricted', 'advice', 'guide', 'report'];

/** A route's notices that apply on `today` (YYYY-MM-DD), closures first. */
export function activeNoticesFor(notices: Notice[], routeId: string, today: string): Notice[] {
	return notices
		.filter((n) => n.routeIds.includes(routeId) && n.from <= today && (n.until === null || n.until >= today))
		.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "27 May 2026", "December 2026" or "2025": a date at the precision it gives; null when it has none. */
export function noticeDate(date: string | null | undefined): string | null {
	if (!date || !NOTICE_DATE.test(date)) return null;
	const [y, m, d] = date.split('-');
	if (!m) return y;
	const month = MONTHS[Number(m) - 1];
	if (!month) return null;
	return d ? `${Number(d)} ${month} ${y}` : `${month} ${y}`;
}

/** The last day a date covers: a month or a year runs to its end. */
function endOf(date: string): Date {
	const [y, m, d] = date.split('-').map(Number);
	if (d) return new Date(Date.UTC(y, m - 1, d));
	if (m) return new Date(Date.UTC(y, m, 0));
	return new Date(Date.UTC(y, 11, 31));
}

/** Older than this, a notice may have changed. */
export const STALE_DAYS = 92;

/** True when a date is missing, or ended more than three months before `today`. */
export function isStale(date: string | null | undefined, today: Date = new Date()): boolean {
	if (!date || !NOTICE_DATE.test(date)) return true;
	return today.getTime() - endOf(date).getTime() > STALE_DAYS * 86_400_000;
}

const HEAD: Record<NoticeKind, string> = {
	closed: 'Closure notice', restricted: 'Notice', advice: 'Notice', guide: "Guide's note", report: 'Report'
};

/** "Closure notice of 27 May 2026 (may have changed)": what a notice is, by its date, and whether it may be out of date. */
export function noticeLabel(n: Pick<Notice, 'kind' | 'from'> & Partial<Pick<Notice, 'date' | 'mayHaveChanged'>>, today: Date = new Date()): string {
	const date = n.date === undefined ? n.from : n.date;
	const when = noticeDate(date);
	const head = when ? `${HEAD[n.kind]} of ${when}` : `${HEAD[n.kind]}, undated`;
	return n.mayHaveChanged || isStale(date, today) ? `${head} (may have changed)` : head;
}

/** The label of a route's closure notice, for its row in a list; null when it has none. */
export function routeClosure(notices: Notice[], routeId: string, today: Date = new Date()): string | null {
	const day = today.toISOString().slice(0, 10);
	const c = activeNoticesFor(notices, routeId, day).find((n) => n.kind === 'closed');
	return c ? noticeLabel(c, today) : null;
}

/** The notices in use, and when they were read from the site (null: the copy the app carries). */
export interface NoticeState { file: NoticesFile; fetchedAt: string | null }

const BUNDLED: NoticeState = { file: parseNotices(bundled) ?? { version: 1, updatedAt: '1970-01-01T00:00:00Z', notices: [] }, fetchedAt: null };

function readKept(): NoticeState | null {
	try {
		const raw = globalThis.localStorage?.getItem(KEY);
		if (!raw) return null;
		const v = JSON.parse(raw) as { fetchedAt?: unknown; file?: unknown };
		const file = parseNotices(v.file);
		return file && typeof v.fetchedAt === 'string' ? { file, fetchedAt: v.fetchedAt } : null;
	} catch {
		return null;
	}
}

const newest = (...all: (NoticeState | null)[]): NoticeState =>
	all.reduce<NoticeState>((best, s) => (s && Date.parse(s.file.updatedAt) > Date.parse(best.file.updatedAt) ? s : best), BUNDLED);

const state = writable<NoticeState>(newest(readKept()));
export const noticeState: Readable<NoticeState> = { subscribe: state.subscribe };

/**
 * Reads the site's file. With no signal, or a broken answer, the last good copy stays; an older
 * file never replaces a newer one.
 */
export async function refreshNotices(fetchFn: typeof fetch = fetch, now = new Date()): Promise<void> {
	let remote: NoticeState | null = null;
	try {
		const res = await fetchFn(NOTICES_URL, { cache: 'no-store' });
		const file = res.ok ? parseNotices(await res.json()) : null;
		if (file) remote = { file, fetchedAt: now.toISOString() };
	} catch { /* no signal: the kept copy serves */ }
	const kept = newest(readKept());
	// The site's copy wins a tie, so "as of" moves on when nothing has changed.
	const best = remote && Date.parse(remote.file.updatedAt) >= Date.parse(kept.file.updatedAt) ? remote : kept;
	if (best === remote) {
		try { globalThis.localStorage?.setItem(KEY, JSON.stringify(remote)); } catch { /* not kept */ }
	}
	state.set(best);
}
