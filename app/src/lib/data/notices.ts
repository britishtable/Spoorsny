import { writable, type Readable } from 'svelte/store';
import bundled from '../../../static/notices.json';

/**
 * Closures and notices that change faster than the app does. The site publishes notices.json
 * (app/static/notices.json, at https://spoorsny.app/notices.json); the app reads it when it has
 * signal, keeps the last good copy on the phone for when it hasn't, and carries the copy it was
 * built with for a first start with no signal. So a closure published today reaches phones
 * without a Play release.
 *
 * Every notice is in the managing body's words, with its source and the day it was checked.
 */
export type NoticeKind = 'closed' | 'restricted' | 'advice';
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
}
export interface NoticesFile { version: 1; updatedAt: string; notices: Notice[] }

export const NOTICES_URL = 'https://spoorsny.app/notices.json';
const KEY = 'spoorsny.notices';
const KINDS: NoticeKind[] = ['closed', 'restricted', 'advice'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const isNotice = (n: unknown): n is Notice => {
	const x = n as Partial<Notice> | null;
	return !!x && typeof x.id === 'string' && KINDS.includes(x.kind as NoticeKind) &&
		Array.isArray(x.routeIds) && x.routeIds.every((r) => typeof r === 'string') &&
		typeof x.text === 'string' && x.text.trim() !== '' && typeof x.source === 'string' && x.source.trim() !== '' &&
		typeof x.from === 'string' && DAY.test(x.from) && (x.until === null || (typeof x.until === 'string' && DAY.test(x.until))) &&
		typeof x.checked === 'string' && DAY.test(x.checked) &&
		(x.sourceUrl === undefined || (typeof x.sourceUrl === 'string' && /^https:\/\//.test(x.sourceUrl)));
};

/** The file if `v` is one; a notice that is not whole is left out, the rest kept. */
export function parseNotices(v: unknown): NoticesFile | null {
	const f = v as Partial<NoticesFile> | null;
	if (!f || f.version !== 1 || typeof f.updatedAt !== 'string' || Number.isNaN(Date.parse(f.updatedAt)) || !Array.isArray(f.notices)) {
		return null;
	}
	return { version: 1, updatedAt: f.updatedAt, notices: f.notices.filter(isNotice) };
}

/** A route's notices that apply on `today` (YYYY-MM-DD). */
export function activeNoticesFor(notices: Notice[], routeId: string, today: string): Notice[] {
	return notices.filter((n) => n.routeIds.includes(routeId) && n.from <= today && (n.until === null || n.until >= today));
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
