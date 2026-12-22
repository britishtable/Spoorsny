import { describe, it, expect, beforeEach } from 'vitest';
import { parseNotices, activeNoticesFor, refreshNotices, noticeState, type NoticesFile } from './notices';
import { get } from 'svelte/store';

const file = (over: Partial<NoticesFile> = {}): NoticesFile => ({
	version: 1, updatedAt: '2026-12-22T06:00:00Z',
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
		expect(get(noticeState).file.updatedAt).toBe('2026-12-22T00:00:00Z'); // the bundled copy
	});
});
