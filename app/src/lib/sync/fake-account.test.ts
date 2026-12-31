import { describe, expect, it } from 'vitest';
import { BASE, fakeAccount, type HikeWrite } from './fake-account';

const hike = (over: Partial<HikeWrite> = {}): HikeWrite => ({
	routeId: 'r1', title: '', description: '', hideEnds: false, date: '2026-07-21', notes: '', visibility: 'PRIVATE', notesVisibility: 'PRIVATE',
	startedAt: '2026-07-21T06:00:00Z', finishedAt: '2026-07-21T09:00:00Z', updatedAt: '2026-11-18T10:00:00.000Z', deleted: false, plan: null, review: null, shareConfirmed: false, ...over
});
const review = (over: Partial<NonNullable<HikeWrite['review']>>, more: Partial<HikeWrite> = {}) =>
	hike({ ...more, review: over as HikeWrite['review'] });
const line = (over: Partial<NonNullable<HikeWrite['line']>> = {}): HikeWrite['line'] =>
	({ fileId: 'file', source: 'RECORDED', startedAt: null, endedAt: null, bbox: null, line: null, ...over });
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe('the stand-in account', () => {
	it.each<[string, HikeWrite, RegExp]>([
		['nothing to say what the hike is', hike({ routeId: null }), /needs a route, a title or a line/],
		['a long title', hike({ title: 'x'.repeat(121) }), /title/],
		['a long description', hike({ description: 'x'.repeat(5001) }), /description/],
		['long notes', hike({ notes: 'x'.repeat(5001) }), /Notes/],
		['a day too long ago', hike({ date: '1949-12-31' }), /between 1950-01-01 and tomorrow/],
		['a day after tomorrow', hike({ date: inDays(3) }), /between 1950-01-01 and tomorrow/],
		['a finish with no start', hike({ startedAt: null }), /needs a start time/],
		['a finish before the start', hike({ finishedAt: '2026-07-21T05:00:00Z' }), /cannot finish before it starts/],
		['a long route id in the plan', hike({ plan: { approach: null, main: 'x'.repeat(201), exit: null, reversed: false } as unknown as HikeWrite['plan'] }), /Plan route ids/],
		['a large summary', hike({ summary: { x: 'x'.repeat(65 * 1024) } as unknown as HikeWrite['summary'] }), /64 KB/],
		['a distance below nothing', hike({ distanceM: -1 }), /out of range/],
		['part of a metre climbed', hike({ ascentM: 1.5 }), /out of range/],
		['a mark that is too great', hike({ figuresMark: 10_001 }), /out of range/],
		['a line both brought and removed', hike({ line: line(), lineRemoved: true }), /both bring a line and remove it/],
		['a line that ends before it starts', hike({ line: line({ startedAt: '2026-07-21T09:00:00Z', endedAt: '2026-07-21T06:00:00Z' }) }), /line cannot end before it starts/],
		['half a box', hike({ line: line({ bbox: [1, 2] }) }), /bbox/],
		['a line of one point', hike({ line: line({ line: [[[18, -33]]] }) }), /at least two points/],
		['a review with no answer', review({ note: ' ' }), /at least one answer/],
		['enjoyment below one', review({ enjoyment: 0 }), /from 1 to 5/],
		['enjoyment above five', review({ enjoyment: 6 }), /from 1 to 5/],
		['a long review', review({ note: 'x'.repeat(2001) }), /too long/],
		['a long account of what happened', review({ safety: 'NO', safetyNote: 'x'.repeat(1001) }), /too long/],
		['what happened, and not whether it felt safe', review({ enjoyment: 3, safetyNote: 'Rocks' }), /felt safe/],
		['a review of a hike under way', review({ enjoyment: 3 }, { finishedAt: null }), /Finish the hike/],
		['a review of a hike to come', review({ enjoyment: 3 }, { date: inDays(1), startedAt: null, finishedAt: null }), /once it's happened/]
	])('refuses %s with a 400', async (_, body, says) => {
		const server = fakeAccount();
		let refused: { status?: number; message?: string } | undefined;
		try { server.putHike('user-a', 'h', body); } catch (e) { refused = e as typeof refused; }
		expect(refused).toMatchObject({ status: 400 });
		expect(refused!.message ?? '').toMatch(says);
		expect(server.hike('h')).toBeUndefined();
	});

	it.each(['hikes/h/line/upload', 'routes/file/upload'])('counts no upload that it refuses for the email address: %s', async (path) => {
		const server = fakeAccount();
		const ask = async () => (await server.fetch(`${BASE}/api/v2/${path}`, {
			method: 'POST', headers: { Authorization: 'Bearer tok-a' }, body: JSON.stringify({ bytes: 10, fileId: 'file' })
		})).status;
		Object.assign(server.net, { verified: false, uploadsAnHour: 1 });
		expect([await ask(), await ask()]).toEqual([403, 403]);
		server.net.verified = true;
		expect([await ask(), await ask()]).toEqual([200, 429]);
	});

	it('takes the hike these are changes of', () => {
		const server = fakeAccount();
		expect(server.putHike('user-a', 'h', hike({ review: { enjoyment: 3 } as HikeWrite['review'] }))).toMatchObject({ id: 'h', deleted: false });
	});
});
