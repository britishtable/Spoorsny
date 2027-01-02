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
/** The day in South Africa, which is the account's, so many days from now. */
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000 + 2 * 3600_000).toISOString().slice(0, 10);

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
		['a line from a phone that knows of none', hike({ line: line(), knowsNoLine: true }), /bring a line and know of none/],
		['a deletion with a line from a phone that knows of none', hike({ line: line(), knowsNoLine: true, deleted: true }), /bring a line and know of none/],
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

// The server's own tests of this are in HikePartApiTest.
describe('the part of its recording that a hike is, on the stand-in account', () => {
	const at = (hhmm: string) => `2026-07-21T${hhmm}:00Z`;
	const MOVED = at('10:00');
	type Line = NonNullable<HikeWrite['line']>;
	const given = (finish: string, distanceM: number, figuresMark: number, line: Partial<Line>, over: Partial<HikeWrite>): HikeWrite => hike({
		title: 'Walk', startedAt: at('06:00'), finishedAt: finish, distanceM, ascentM: 1, movingS: 1, figuresMark,
		line: { fileId: 'file', source: 'RECORDED', startedAt: at('06:00'), endedAt: finish, bbox: [18, -34, 18 + distanceM / 1e5, -33], line: [[[18, -33.5], [18 + distanceM / 1e5, -33.5]]], ...line }, ...over
	});
	const whole = (over: Partial<HikeWrite> = {}, movedAt?: string) => given(at('09:00'), 3000, 103, movedAt ? { part: { from: null, to: null, movedAt } } : {}, over);
	const part = (over: Partial<HikeWrite> = {}, movedAt = MOVED, to = at('08:00')) => given(at('08:00'), 2000, 3, { part: { from: null, to, movedAt } }, over);
	const [early, late] = ['2026-11-18T09:00:00.000Z', '2026-11-18T11:00:00.000Z'];
	const isThePart = (h: unknown) => expect(h).toMatchObject({
		distanceM: 2000, figuresMark: 3, startedAt: at('06:00'), finishedAt: at('08:00'), part: { from: null, to: at('08:00'), movedAt: MOVED },
		line: { endedAt: at('08:00'), bbox: [18, -34, 18.02, -33], part: { from: null, to: at('08:00'), movedAt: MOVED } }
	});
	const isTheWhole = (h: unknown) => expect(h).toMatchObject({ distanceM: 3000, figuresMark: 103, finishedAt: at('09:00'), line: { endedAt: at('09:00'), bbox: [18, -34, 18.03, -33] } });
	const keepsItsMarks = (h: unknown) => expect(h).toMatchObject({ line: null, distanceM: 2000, finishedAt: at('08:00'), part: { from: null, to: at('08:00'), movedAt: MOVED } });
	const account = () => {
		const server = fakeAccount();
		server.putFile('user-a', 'file', new Blob(['x']));
		return { server, put: (w: HikeWrite, id = 'h') => server.putHike('user-a', id, w), file: () => server.putFile('user-a', 'file', new Blob(['x'])) };
	};

	it('is kept with its line and figures, whatever their mark', () => {
		const { put } = account();
		const first = put(whole());
		isTheWhole(first);
		expect([first.part, first.line!.part]).toEqual([null, null]);
		isThePart(put(part()));
	});

	it('is not undone by a write that says nothing of it, or has an earlier one: the rest of that is taken', () => {
		const { put } = account();
		put(part());
		for (const w of [whole(), whole({ line: undefined }), whole({}, at('09:59'))]) {
			const h = put({ ...w, title: 'Changed', updatedAt: late });
			isThePart(h);
			expect(h.title).toBe('Changed');
		}
	});

	it('is taken from an older write when it was moved later, and that alone', () => {
		const { put } = account();
		const { revision } = put(whole({ title: 'Later' }));
		const h = put(part({ updatedAt: early }));
		isThePart(h);
		expect(h.title).toBe('Later');
		expect(h.revision).toBeGreaterThan(revision);
		isTheWhole(put(whole({ updatedAt: early }, at('10:01'))));
	});

	it.each([early, late])('stays whole when another was moved at the very same moment (%s)', (updatedAt) => {
		const { put } = account();
		put(part());
		isThePart(put(whole({ updatedAt }, MOVED)));
	});

	it('takes better figures of the same part, and no worse', () => {
		const { put } = account();
		put(part());
		expect(put(part({ distanceM: 2010, figuresMark: 103, updatedAt: early }))).toMatchObject({ distanceM: 2010, figuresMark: 103 });
		expect(put(part({ distanceM: 1, figuresMark: 3, updatedAt: late }))).toMatchObject({ distanceM: 2010, figuresMark: 103 });
	});

	it('moved by a clock that is fast, is moved now', () => {
		const { server, put } = account();
		server.net.clock = '2026-11-18T12:00:00.000Z';
		expect(put(part({}, '2026-11-19T12:00:00Z')).part!.movedAt).toBe('2026-11-18T12:00:00Z');
		server.net.clock = '2026-11-18T12:01:00.000Z';
		isTheWhole(put(whole({}, '2026-11-18T12:01:00Z')));
	});

	it.each<[string, HikeWrite]>([
		['no time of moving', part({}, null as never)],
		['an end before its start', given(at('08:00'), 1, 3, { part: { from: at('09:00'), to: at('08:00'), movedAt: MOVED } }, {})],
		['a line that starts before it', given(at('08:00'), 1, 3, { part: { from: at('07:00'), to: null, movedAt: MOVED } }, { startedAt: at('07:00') })],
		['a hike that starts before it', given(at('08:00'), 1, 3, { startedAt: at('07:00'), part: { from: at('07:00'), to: null, movedAt: MOVED } }, {})],
		['a line that ends after it', given(at('08:00'), 1, 3, { endedAt: at('09:00'), part: { from: null, to: at('08:00'), movedAt: MOVED } }, {})],
		['a hike that ends after it', part({ finishedAt: at('09:00') })]
	])('is refused with %s', (_, w) => {
		expect(() => account().put(w)).toThrow("A hike's line must be inside the part of its recording that is the hike.");
	});

	it.each([early, late])('goes with its line to the hike that takes the file, and stays on the one that gives it (%s)', (updatedAt) => {
		for (const w of [whole({ updatedAt }), whole({ updatedAt }, at('09:59'))]) {
			const { server, put } = account();
			put(part(), 'file');
			put(hike({ title: 'Mine' }), 'own');
			isThePart(put(w, 'own'));
			keepsItsMarks(server.hike('file'));
			keepsItsMarks(put(whole({ updatedAt: late }), 'file'));
		}
		// Moved later says nothing of which is wider: it is no wider for that, nor when it is sent again. Once the hike has the
		// line, a later move is the hiker's word on it.
		const { server, put } = account();
		put(part(), 'file');
		put(hike({ title: 'Mine' }), 'own');
		for (let i = 0; i < 2; i++) {
			expect(put(whole({ updatedAt }, at('10:01')), 'own')).toMatchObject({ distanceM: 2000, finishedAt: at('08:00'), line: { endedAt: at('08:00'), part: { from: null, to: at('08:00'), movedAt: '2026-07-21T10:01:00.001Z' } } });
			keepsItsMarks(server.hike('file'));
		}
		isTheWhole(put(whole({ updatedAt }, at('10:02')), 'own'));
	});

	it('a part moved at this very moment is not given a later one than now, though it is 1 ms after the giver’s', () => {
		const { server, put } = account();
		put(part({}, at('10:00')), 'file');
		put(hike({ title: 'Mine' }), 'own');
		server.net.clock = at('10:00');
		const narrow = given(at('07:30'), 1000, 3, { part: { from: null, to: at('07:30'), movedAt: at('10:00') } }, { title: 'Mine', updatedAt: late });
		expect(Date.parse(put(narrow, 'own').part!.movedAt)).toBe(Date.parse(at('10:00')));
	});

	it.each([early, late])('a wider part moved by a clock that is fast waits for its moment (%s)', (updatedAt) => {
		const { server, put } = account();
		put(part(), 'file');
		const before = put(hike({ title: 'Mine' }), 'own');
		server.net.clock = '2026-07-21T11:00:00.000Z';
		for (const clock of ['2026-07-21T11:00:00.000Z', '2026-07-21T12:00:00.000Z']) {
			server.net.clock = clock;
			expect(put(whole({ updatedAt }, at('12:00')), 'own')).toMatchObject({ line: null, part: null, distanceM: before.distanceM });
			expect(server.hike('file')!.line).not.toBeNull();
		}
		server.net.clock = '2026-07-21T12:00:00.001Z';
		expect(put(whole({ updatedAt }, at('12:00')), 'own')).toMatchObject({ distanceM: 2000, line: { part: { to: at('08:00'), movedAt: '2026-07-21T12:00:00.001Z' } } });
	});

	it.each([early, late])('marks that the taking hike kept when it lost its line are not undone by an earlier move (%s)', (updatedAt) => {
		const { put, file } = account();
		put(given(at('07:00'), 1000, 3, { part: { from: null, to: at('07:00'), movedAt: at('10:10') } }, { title: 'Mine' }), 'own');
		put(hike({ title: 'Mine', updatedAt: late, lineRemoved: true }), 'own');
		file();
		// The giver was moved after them, and the write before.
		put(part({}, at('10:20')), 'file');
		for (const w of [whole({ updatedAt: late }), whole({ updatedAt: late }, at('10:05')), between(null, at('07:30'), at('10:05'), { updatedAt: late })]) {
			expect(put({ ...w, updatedAt }, 'own')).toMatchObject({ line: null, part: { to: at('07:00'), movedAt: at('10:10') } });
		}
	});

	/** The hiker's own hike from 06:00 or later to 09:00 or sooner, as a phone cut it. */
	const between = (from: string | null, to: string | null, movedAt: string, over: Partial<HikeWrite> = {}) => {
		const [start, finish] = [from ?? at('06:00'), to ?? at('09:00')];
		return given(finish, (Date.parse(finish) - Date.parse(start)) / 3600, 3, { startedAt: start, part: { from, to, movedAt } }, { title: 'Mine', startedAt: start, ...over });
	};

	it.each([early, late])('a hike that takes the file with a part no wider than the giver has of it keeps its own, moved just after the giver (%s)', (updatedAt) => {
		const { server, put } = account();
		put(part(), 'file');
		put(hike({ title: 'Mine' }), 'own');
		const own = put(between(null, at('07:00'), at('09:30'), { updatedAt }), 'own');
		expect(own).toMatchObject({ distanceM: 1000, finishedAt: at('07:00'), line: { fileId: 'file', endedAt: at('07:00'), part: { from: null, to: at('07:00'), movedAt: '2026-07-21T10:00:00.001Z' } } });
		expect(own.part).toEqual(own.line!.part);
		keepsItsMarks(server.hike('file'));
		// The giver's own marks, sent again, do not reach it.
		put(part({ updatedAt: late }), 'file');
		expect(server.hike('own')).toEqual(own);
	});

	it('such a part moved later than the giver keeps its own moment, and the same end is no wider', () => {
		const { put } = account();
		put(part(), 'file');
		expect(put(between(at('06:30'), at('08:00'), at('10:20')), 'own')).toMatchObject({ startedAt: at('06:30'), finishedAt: at('08:00'), part: { from: at('06:30'), to: at('08:00'), movedAt: at('10:20') } });
	});

	it.each([early, late])('no line is taken where each part is wider on one side, and the giver keeps its own (%s)', (updatedAt) => {
		const { server, put } = account();
		const made = put(part(), 'file');
		const before = put(hike({ title: 'Mine' }), 'own');
		for (const movedAt of [at('09:30'), at('10:30')]) {
			const h = put(between(at('06:30'), null, movedAt, { title: 'With it', updatedAt }), 'own');
			const { startedAt, finishedAt, distanceM, ascentM, movingS, figuresMark } = before;
			expect(h).toMatchObject({ line: null, part: null, title: updatedAt === late ? 'With it' : 'Mine', startedAt, finishedAt, distanceM, ascentM, movingS, figuresMark });
			expect(server.hike('file')).toEqual(made);
		}
		// With the narrower of the two on each side.
		expect(put(between(at('06:30'), at('08:00'), at('10:40'), { updatedAt }), 'own')).toMatchObject({ startedAt: at('06:30'), line: { fileId: 'file', part: { from: at('06:30'), to: at('08:00'), movedAt: at('10:40') } } });
		keepsItsMarks(server.hike('file'));
	});

	it('a new hike whose line is not taken so has no times or figures of it yet', () => {
		const { put } = account();
		put(part(), 'file');
		expect(put(between(at('06:30'), null, at('10:30')), 'own')).toMatchObject({ title: 'Mine', line: null, part: null, startedAt: null, finishedAt: null, distanceM: null });
	});

	it('a line refused because its file was trimmed brings none of the whole recording’s times or figures (HikeService.trimmedAway)', () => {
		const { server, put, file } = account();
		put(part(), 'file');
		put(part({ lineRemoved: true, line: undefined, updatedAt: late }), 'file');
		keepsItsMarks(server.hike('file'));
		file();
		// A hike new to the account: nothing of the whole is kept for it.
		expect(put(whole({ title: 'Mine' }), 'new')).toMatchObject({ title: 'Mine', line: null, part: null, startedAt: null, finishedAt: null, distanceM: null, ascentM: null, movingS: null, figuresMark: null });
		// One that was there keeps its own times and figures, and takes the rest of the write.
		put(hike({ title: 'Was', startedAt: at('06:00'), finishedAt: at('07:00'), distanceM: 700, figuresMark: 1 }), 'was');
		expect(put(whole({ title: 'Is', updatedAt: late }), 'was')).toMatchObject({ title: 'Is', line: null, startedAt: at('06:00'), finishedAt: at('07:00'), distanceM: 700, figuresMark: 1 });
		// An older write, with better figures of the whole: none.
		expect(put(whole({ title: 'Older', updatedAt: early, figuresMark: 9000 }), 'was')).toMatchObject({ title: 'Is', line: null, finishedAt: at('07:00'), distanceM: 700, figuresMark: 1 });
		// The recording's own hike is not refused its file so.
		expect(server.hike('new')!.line).toBeNull();
	});

	it('the part of the giver is taken where that is no wider than the write has, whenever each was moved', () => {
		for (const movedAt of [at('09:30'), at('10:30')]) {
			const { server, put } = account();
			put(given(at('08:00'), 1500, 3, { startedAt: at('06:30'), part: { from: at('06:30'), to: at('08:00'), movedAt: MOVED } }, { startedAt: at('06:30') }), 'file');
			expect(put(between(null, at('08:00'), movedAt), 'own')).toMatchObject({
				distanceM: 1500, startedAt: at('06:30'), line: { startedAt: at('06:30'), part: { from: at('06:30'), to: at('08:00'), movedAt: movedAt === at('09:30') ? MOVED : '2026-07-21T10:30:00.001Z' } }
			});
			expect(server.hike('file')).toMatchObject({ line: null, part: { from: at('06:30') } });
		}
	});

	it.each([early, late])('stays when the line is removed, and only the same or a later one brings a line back (%s)', (updatedAt) => {
		const { put, file } = account();
		put(part());
		keepsItsMarks(put(whole({ updatedAt, line: undefined, lineRemoved: true, removedFileId: 'file' })));
		file();
		for (const w of [whole({ updatedAt: early }), whole({ updatedAt: late }), whole({ updatedAt: late, line: undefined })]) keepsItsMarks(put(w));
		isThePart(put(part({ updatedAt: late })));
		put(whole({ updatedAt: late, line: undefined, lineRemoved: true }));
		file();
		isTheWhole(put(whole({ updatedAt: late }, at('10:01'))));
	});

	it.each([early, late])('moved on the hike made for the recording, goes to the hike that has its line by now (%s)', (updatedAt) => {
		const { server, put } = account();
		put(whole(), 'file');
		const own = put(whole({ title: 'Mine' }), 'own');
		put(part({ updatedAt }), 'file');
		isThePart(server.hike('own'));
		expect(server.hike('own')).toMatchObject({ title: 'Mine', updatedAt: '2026-11-18T10:00:00.001Z' });
		expect(server.hike('own')!.revision).toBeGreaterThan(own.revision);
		keepsItsMarks(server.hike('file'));
	});

	it('moved there, makes the hike with the line no later than now', () => {
		const { server, put } = account();
		server.net.clock = '2026-11-18T10:00:00.000Z';
		put(whole(), 'file');
		put(whole(), 'own');
		put(part(), 'file');
		isThePart(server.hike('own'));
		expect(server.hike('own')!.updatedAt).toBe('2026-11-18T10:00:00Z');
	});

	it.each<[string, HikeWrite]>([
		['wider', whole({ updatedAt: late }, at('10:01'))], ['no later', given(at('07:00'), 1000, 3, { part: { from: null, to: at('07:00'), movedAt: MOVED } }, { updatedAt: late })]
	])('moved there and %s, does not reach the hike with the line', (_, w) => {
		const { server, put } = account();
		put(whole(), 'file');
		const own = put(part(), 'own');
		const made = put(w, 'file');
		expect(server.hike('own')).toEqual(own);
		expect(made).toMatchObject({ line: null, distanceM: w.distanceM, finishedAt: w.finishedAt });
		expect(made.part).toEqual(w.line!.part);
	});

	it('moved there, goes to the hike with the line though the made one is deleted', () => {
		const { server, put } = account();
		put(whole(), 'file');
		put(whole(), 'own');
		put(whole({ deleted: true, line: undefined }), 'file');
		expect(put(part({ updatedAt: late }), 'file')).toMatchObject({ deleted: true, part: null });
		isThePart(server.hike('own'));
	});

	it.each([early, late])('of a file that no hike has: another hike takes that only with the part, or a later one (%s)', (updatedAt) => {
		const lost = () => {
			const { put, file } = account();
			put(part(), 'file');
			put(whole({ line: undefined, lineRemoved: true, updatedAt: late }), 'file');
			file();
			put(hike({ title: 'Mine' }), 'own');
			return put;
		};
		for (const w of [whole({ updatedAt }), whole({ updatedAt }, at('09:59')), whole({ updatedAt }, MOVED)]) expect(lost()(w, 'own')).toMatchObject({ line: null, part: null });
		isThePart(lost()(part({ updatedAt }), 'own'));
		isTheWhole(lost()(whole({ updatedAt }, at('10:01')), 'own'));
	});

	it('another line than the one removed stays, with its figures', () => {
		const { put } = account();
		put(whole());
		isTheWhole(put(hike({ title: 'Walk', startedAt: at('06:00'), finishedAt: at('09:00'), distanceM: 1, figuresMark: 203, lineRemoved: true, removedFileId: 'other', updatedAt: late })));
	});

	it('goes with the hike', () => {
		const { put } = account();
		put(part());
		expect(put(part({ deleted: true }))).toMatchObject({ line: null, part: null, finishedAt: null });
	});
});

describe('a phone that knows of no line, for the stand-in account (rules 12 and 13)', () => {
	const ID = 'h';
	const later = '2026-11-19T10:00:00.000Z';
	const older = '2026-11-17T10:00:00.000Z';
	const withLine = (over: Partial<HikeWrite> = {}) => {
		const server = fakeAccount();
		server.putFile('user-a', 'file', new Blob(['x']));
		server.putHike('user-a', ID, hike({ line: line({ line: [[[18, -33], [18.1, -33]]] }), ...over }));
		expect(server.hike(ID)!.line!.fileId).toBe('file');
		return server;
	};

	it.each([['later', later], ['older', older]])('a deletion is not applied, and changes nothing: %s', (_, updatedAt) => {
		const server = withLine();
		const was = structuredClone(server.hike(ID));
		expect(server.putHike('user-a', ID, hike({ deleted: true, knowsNoLine: true, updatedAt }))).toEqual(was);
		expect(server.hike(ID)).toEqual(was);
		expect(server.objects.size).toBe(1);
	});

	it('a deletion that says nothing of it, or of a hike with no line, is applied', () => {
		const server = withLine();
		expect(server.putHike('user-a', ID, hike({ deleted: true, updatedAt: later })).deleted).toBe(true);
		expect(server.objects.size).toBe(0);
		server.putHike('user-a', 'bare', hike());
		expect(server.putHike('user-a', 'bare', hike({ deleted: true, knowsNoLine: true, updatedAt: later })).deleted).toBe(true);
	});

	it('the hike is not shared with more people, and is with fewer; the rest of the write is taken', () => {
		const server = withLine();
		expect(server.putHike('user-a', ID, hike({ visibility: 'FRIENDS', shareConfirmed: true, title: 'New', knowsNoLine: true, updatedAt: later }))).toMatchObject({ visibility: 'PRIVATE', shareConfirmed: false, title: 'New', line: { fileId: 'file' } });
		const shared = withLine({ visibility: 'PUBLIC', shareConfirmed: true });
		expect(shared.putHike('user-a', ID, hike({ visibility: 'FRIENDS', knowsNoLine: true, updatedAt: later }))).toMatchObject({ visibility: 'FRIENDS', shareConfirmed: true });
		shared.putHike('user-a', 'bare', hike());
		expect(shared.putHike('user-a', 'bare', hike({ visibility: 'FRIENDS', knowsNoLine: true, updatedAt: later })).visibility).toBe('FRIENDS');
	});

	it('the line goes only where the write names it', () => {
		const server = withLine();
		expect(server.putHike('user-a', ID, hike({ lineRemoved: true, knowsNoLine: true, updatedAt: later })).line).not.toBeNull();
		expect(server.putHike('user-a', ID, hike({ lineRemoved: true, removedFileId: 'other', knowsNoLine: true, updatedAt: older })).line).not.toBeNull();
		expect(server.putHike('user-a', ID, hike({ lineRemoved: true, removedFileId: 'file', knowsNoLine: true, updatedAt: later })).line).toBeNull();
	});

	it('an older write gives no line to a hike shared since with more people than it says', () => {
		const give = (visibility: HikeWrite['visibility'], says: HikeWrite['visibility']) => {
			const server = fakeAccount();
			server.putFile('user-a', 'file', new Blob(['x']));
			server.putHike('user-a', ID, hike({ visibility, updatedAt: later }));
			return server.putHike('user-a', ID, hike({ visibility: says, line: line(), updatedAt: older, distanceM: 500 }));
		};
		expect(give('FRIENDS', 'PRIVATE').line).toBeNull();
		expect(give('PUBLIC', 'FRIENDS').line).toBeNull();
		expect(give('FRIENDS', 'FRIENDS').line).not.toBeNull();
		expect(give('PRIVATE', 'PRIVATE').line).not.toBeNull();
	});

	it('the older line refused, a hike that kept marks gets no figures from it', () => {
		const server = fakeAccount();
		server.putFile('user-a', 'file', new Blob(['x']));
		const part = { from: null, to: '2026-07-21T08:00:00Z', movedAt: '2026-07-21T10:00:00Z' };
		const inside = { startedAt: '2026-07-21T06:00:00Z', finishedAt: '2026-07-21T08:00:00Z' };
		server.putHike('user-a', ID, hike({ ...inside, line: line({ part }) }));
		server.putHike('user-a', ID, hike({ ...inside, visibility: 'FRIENDS', lineRemoved: true, updatedAt: later }));
		expect(server.hike(ID)).toMatchObject({ line: null, part: { to: '2026-07-21T08:00:00Z' } });
		server.putFile('user-a', 'file', new Blob(['x']));
		const moved = { ...part, movedAt: '2026-07-21T11:00:00Z' };
		expect(server.putHike('user-a', ID, hike({ ...inside, line: line({ part: moved }), updatedAt: older, distanceM: 500 }))).toMatchObject({ line: null, distanceM: null });
	});
});
