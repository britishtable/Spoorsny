import { describe, it, expect, beforeEach } from 'vitest';
import { parseNotices, activeNoticesFor, refreshNotices, noticeState, noticeLabel, isStale, routeClosure, type NoticesFile } from './notices';
import bundledFile from '../../../static/notices.json';
import { get } from 'svelte/store';

const file = (over: Partial<NoticesFile> = {}): NoticesFile => ({
	// Newer than any copy the app carries, as a file the site publishes after a release is.
	version: 1, updatedAt: '2099-01-01T00:00:00Z',
	notices: [{
		id: 'skeleton-bridge', kind: 'closed', routeIds: ['skeleton-gorge'],
		text: 'Skeleton Gorge is closed above the waterfall after storm damage.',
		source: 'SANParks Table Mountain National Park', sourceUrl: 'https://www.sanparks.org/',
		from: '2026-12-20', until: null, checked: '2026-12-22'
	}],
	...over
});

describe('parseNotices', () => {
	it('takes a whole file and refuses a broken one', () => {
		expect(parseNotices(file())?.notices).toHaveLength(1);
		expect(parseNotices({ version: 1, notices: 'x' })).toBeNull();
		expect(parseNotices(null)).toBeNull();
	});
	it('drops a notice with no source or an unknown kind, keeping the rest', () => {
		const f = file();
		const bad = { ...f.notices[0], id: 'no-source', source: '' };
		const odd = { ...f.notices[0], id: 'odd', kind: 'party' };
		expect(parseNotices({ ...f, notices: [...f.notices, bad, odd] })!.notices.map((n) => n.id)).toEqual(['skeleton-bridge']);
	});
});

describe('activeNoticesFor', () => {
	it('gives a route its notices from their first day to their last', () => {
		const ns = file().notices;
		expect(activeNoticesFor(ns, 'skeleton-gorge', '2026-12-19')).toEqual([]);
		expect(activeNoticesFor(ns, 'skeleton-gorge', '2026-12-20')).toHaveLength(1);
		expect(activeNoticesFor(ns, 'other', '2026-12-21')).toEqual([]);
		const ended = [{ ...ns[0], until: '2026-12-21' }];
		expect(activeNoticesFor(ended, 'skeleton-gorge', '2026-12-21')).toHaveLength(1);
		expect(activeNoticesFor(ended, 'skeleton-gorge', '2026-12-22')).toEqual([]);
	});
});

describe('refreshNotices', () => {
	beforeEach(() => localStorage.clear());

	it("reads the site's file and keeps it on the phone", async () => {
		const ok = async () => new Response(JSON.stringify(file()), { status: 200 });
		await refreshNotices(ok as typeof fetch, new Date('2026-12-22T07:40:00Z'));
		const s = get(noticeState);
		expect(s.file.notices).toHaveLength(1);
		expect(s.fetchedAt).toBe('2026-12-22T07:40:00.000Z');
		expect(JSON.parse(localStorage.getItem('spoorsny.notices')!).file.notices).toHaveLength(1);
	});

	it('offline, keeps the last file read, not the older bundled one', async () => {
		const ok = async () => new Response(JSON.stringify(file()), { status: 200 });
		await refreshNotices(ok as typeof fetch, new Date('2026-12-22T07:40:00Z'));
		const down = async () => { throw new TypeError('offline'); };
		await refreshNotices(down as typeof fetch, new Date('2026-12-23T07:40:00Z'));
		const s = get(noticeState);
		expect(s.file.notices).toHaveLength(1);
		expect(s.fetchedAt).toBe('2026-12-22T07:40:00.000Z');
	});

	it('never takes an older file over a newer one it already has', async () => {
		const ok = async () => new Response(JSON.stringify(file()), { status: 200 });
		await refreshNotices(ok as typeof fetch, new Date('2026-12-22T07:40:00Z'));
		const older = async () => new Response(JSON.stringify(file({ updatedAt: '2026-01-01T00:00:00Z', notices: [] })), { status: 200 });
		await refreshNotices(older as typeof fetch, new Date('2026-12-22T08:00:00Z'));
		expect(get(noticeState).file.notices).toHaveLength(1);
	});

	it('the same file read again moves "as of" on', async () => {
		const ok = async () => new Response(JSON.stringify(file()), { status: 200 });
		await refreshNotices(ok as typeof fetch, new Date('2026-12-22T07:40:00Z'));
		await refreshNotices(ok as typeof fetch, new Date('2026-12-22T09:00:00Z'));
		expect(get(noticeState).fetchedAt).toBe('2026-12-22T09:00:00.000Z');
	});

	it('a broken answer from the site changes nothing', async () => {
		const bad = async () => new Response('<html>', { status: 200 });
		await refreshNotices(bad as typeof fetch, new Date());
		expect(get(noticeState).file.updatedAt).toBe(bundledFile.updatedAt); // the bundled copy
	});
});

describe('dated notices', () => {
	const base = file().notices[0];
	const at = new Date('2026-12-22T12:00:00Z');

	it('takes the guide and report kinds and the dated fields, and drops a notice with a bad date', () => {
		const guide = { ...base, id: 'g', kind: 'guide', date: '2020-11', sourceTitle: 'Lion\'s Head B - Mountain Meanders' };
		const report = { ...base, id: 'r', kind: 'report', date: null, mayHaveChanged: true, expectedUntil: '2026-06-20' };
		const bad = { ...base, id: 'bad', date: '20 Nov' };
		const worse = { ...base, id: 'worse', expectedUntil: 'June' };
		expect(parseNotices({ ...file(), notices: [guide, report, bad, worse] })!.notices.map((n) => n.id)).toEqual(['g', 'r']);
	});

	it('names a notice by its own date at the precision it gives, and says when it may have changed', () => {
		expect(noticeLabel({ ...base, date: '2026-12' }, at)).toBe('Closure notice of December 2026');
		expect(noticeLabel({ ...base, kind: 'advice', date: '2026-12' }, at)).toBe('Notice of December 2026');
		expect(noticeLabel({ ...base, kind: 'guide', date: '2020-11' }, at)).toBe("Guide's note of November 2020 (may have changed)");
		expect(noticeLabel({ ...base, kind: 'report', date: null }, at)).toBe('Report, undated (may have changed)');
		expect(noticeLabel({ ...base, date: '2025' }, at)).toBe('Closure notice of 2025 (may have changed)');
	});

	it('dates a notice by its first day when it gives no date of its own', () => {
		expect(noticeLabel(base, at)).toBe('Closure notice of 20 December 2026');
	});

	it('says may have changed when the file says so, however new the notice', () => {
		expect(noticeLabel({ ...base, date: '2026-12-21', mayHaveChanged: true }, at)).toBe('Closure notice of 21 December 2026 (may have changed)');
	});

	it('is stale three months after its date ends: a month runs to its last day', () => {
		expect(isStale('2026-09', new Date('2026-12-30T00:00:00Z'))).toBe(false);
		expect(isStale('2026-09', new Date('2027-01-02T00:00:00Z'))).toBe(true);
		expect(isStale(null, at)).toBe(true);
	});

	it("gives a route's row its closure only, never an update or a guide's note", () => {
		const ns = [
			{ ...base, id: 'c', routeIds: ['a'], date: '2025' },
			{ ...base, id: 'u', kind: 'advice' as const, routeIds: ['b'] },
			{ ...base, id: 'n', kind: 'guide' as const, routeIds: ['b'] }
		];
		expect(routeClosure(ns, 'a', at)).toBe('Closure notice of 2025 (may have changed)');
		expect(routeClosure(ns, 'b', at)).toBeNull();
	});
});

describe('app/static/notices.json', () => {
	const shipped = bundledFile as unknown as NoticesFile;
	const parsed = parseNotices(shipped)!;
	const today = '2026-12-22';
	const on = (id: string) => activeNoticesFor(parsed.notices, id, today);

	it('is whole: the app drops none of its notices', () => {
		expect(parsed.notices.length).toBe(shipped.notices.length);
		expect(new Set(parsed.notices.map((n) => n.id)).size).toBe(parsed.notices.length);
	});

	it('closes Die Gat, Driehoek\'s Waterfall Walk, the Yellowwood Walk and the Lower Cats Path', () => {
		for (const id of ['osm-way-222776883', 'osm-way-33288011', 'osm-10601177', 'osm-way-303371342']) {
			expect(on(id).map((n) => n.kind)).toContain('closed');
		}
	});

	it("gives the Maltese Cross CapeNature's December update, not a closure", () => {
		const ns = on('cape-country--cederberg--maltese-cross-hike');
		expect(ns.map((n) => [n.kind, n.date])).toEqual([['advice', '2026-12']]);
	});

	it("keeps the guide's old Wally's Cave note on Lion's Head B, by its date", () => {
		expect(on('table-mountain--lions-head--lions-head-b').some((n) => n.kind === 'guide' && n.date === '2020-11')).toBe(true);
	});

	it("closes the Lion's Head Jeep Track on the routes that walk it, as SANParks' notice of 16 April 2026 that may have changed", () => {
		const jeep = parsed.notices.find((n) => n.id === 'lions-head-jeep-track-2026')!;
		expect(jeep).toMatchObject({
			kind: 'closed', source: 'SANParks Table Mountain National Park', date: '2026-04-16', from: '2026-04-20',
			until: null, expectedUntil: '2026-06-20', mayHaveChanged: true, checked: '2026-12-22'
		});
		expect(jeep.sourceUrl).toBe('https://www.sanparks.org/parks/table-mountain/notifications');
		expect([...jeep.routeIds].sort()).toEqual([
			'table-mountain--lions-head--lion-s-head-south-east-arete',
			'table-mountain--lions-head--lions-head-360-route',
			'table-mountain--lions-head--lions-head-b'
		]);
		for (const way of ['Kramat trail', 'Upper Rhine Road Trail', 'trail from Kloof Road']) expect(jeep.text).toContain(way);
		expect(routeClosure(parsed.notices, 'table-mountain--lions-head--lions-head-360-route', new Date('2026-12-22T12:00:00Z')))
			.toBe('Closure notice of 16 April 2026 (may have changed)');
		expect(on('osm-14146037').some((n) => n.id === jeep.id)).toBe(false);
	});

	it('says why the Slangolie report is on a route other than Slangolie Ravine', () => {
		for (const id of ['table-mountain--atlantic-west--corridor-ravine', 'osm-19470956']) {
			const r = on(id).find((n) => n.kind === 'report')!;
			expect(r.text).toMatch(/^This route's approach goes up the Slangolie/);
		}
		expect(on('table-mountain--atlantic-west--slangolie-ravine').find((n) => n.kind === 'report')!.text).toMatch(/^Of Slangolie Ravine/);
	});
});
