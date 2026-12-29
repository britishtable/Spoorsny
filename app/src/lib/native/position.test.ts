import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Fix, PositionProblem } from '../position/source';

const plugin = vi.hoisted(() => ({
	checkPermissions: vi.fn(),
	requestPermissions: vi.fn(),
	watchPosition: vi.fn(),
	clearWatch: vi.fn()
}));
vi.mock('@capacitor/geolocation', () => ({ Geolocation: plugin }));

type State = 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale';
const perms = (location: State, coarseLocation: State = location) => ({ location, coarseLocation });
const FINE = perms('granted');
const COARSE = perms('prompt-with-rationale', 'granted');
const PROMPT = perms('prompt');
const RATIONALE = perms('prompt-with-rationale');

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function deferred<T>(): Deferred<T> {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}
const error = (code: string) => Object.assign(new Error(code), { code });
const gloc = (n: number) => error(`OS-PLUG-GLOC-${String(n).padStart(4, '0')}`);
/** Lets every promise already settled run its continuations. */
const settle = () => vi.advanceTimersByTimeAsync(0);

type Report = (position: unknown, err?: unknown) => void;
/** What the plugin would call for the nth native watch. */
const report = (n = 0): Report => plugin.watchPosition.mock.calls[n][1];
const position = {
	timestamp: 1234,
	coords: { longitude: 18.4, latitude: -33.9, accuracy: 12, altitude: 300, speed: 1 }
};

let fixes: Fix[];
let problems: PositionProblem[];
let nativeSource: (typeof import('./position'))['nativeSource'];
const watch = (ask: boolean) => nativeSource.watch((f) => fixes.push(f), (p) => problems.push(p), ask);

beforeEach(async () => {
	vi.useFakeTimers();
	vi.resetModules();
	for (const f of Object.values(plugin)) f.mockReset();
	plugin.checkPermissions.mockResolvedValue(FINE);
	plugin.watchPosition.mockResolvedValue('w1');
	plugin.clearWatch.mockResolvedValue(undefined);
	fixes = [];
	problems = [];
	({ nativeSource } = await import('./position'));
});
afterEach(() => vi.useRealTimers());

describe('nativeSource permissions', () => {
	it('granted watches without asking', async () => {
		watch(true);
		await settle();
		expect(plugin.requestPermissions).not.toHaveBeenCalled();
		expect(plugin.watchPosition).toHaveBeenCalledTimes(1);
		expect(plugin.watchPosition.mock.calls[0][0]).toMatchObject({ enableHighAccuracy: true, maximumAge: 5000 });
		expect(problems).toEqual([]);
	});

	it('prompt with ask requests once then watches', async () => {
		plugin.checkPermissions.mockResolvedValue(PROMPT);
		plugin.requestPermissions.mockResolvedValue(FINE);
		watch(true);
		await settle();
		expect(plugin.requestPermissions).toHaveBeenCalledTimes(1);
		expect(plugin.requestPermissions).toHaveBeenCalledWith({ permissions: ['location'] });
		expect(plugin.watchPosition).toHaveBeenCalledTimes(1);
	});

	it.each([['prompt', PROMPT], ['prompt-with-rationale', RATIONALE], ['denied', perms('denied')]])(
		'%s without ask reports denied and never requests',
		async (_name, status) => {
			plugin.checkPermissions.mockResolvedValue(status);
			watch(false);
			await settle();
			expect(problems).toEqual(['denied']);
			expect(plugin.requestPermissions).not.toHaveBeenCalled();
			expect(plugin.watchPosition).not.toHaveBeenCalled();
		}
	);

	it('refused with ask reports denied, and asks only once', async () => {
		plugin.checkPermissions.mockResolvedValue(PROMPT);
		plugin.requestPermissions.mockResolvedValue(RATIONALE);
		watch(true);
		await settle();
		expect(problems).toEqual(['denied']);
		expect(plugin.requestPermissions).toHaveBeenCalledTimes(1);
		expect(plugin.watchPosition).not.toHaveBeenCalled();
	});

	it('coarse only reports approximate', async () => {
		plugin.checkPermissions.mockResolvedValue(COARSE);
		plugin.requestPermissions.mockResolvedValue(COARSE);
		watch(false);
		await settle();
		expect(problems).toEqual(['approximate']);
		expect(plugin.requestPermissions).not.toHaveBeenCalled();
		// A tap may ask for precise; answering "keep approximate" leaves it approximate.
		watch(true);
		await settle();
		expect(problems).toEqual(['approximate', 'approximate']);
		expect(plugin.requestPermissions).toHaveBeenCalledTimes(1);
		expect(plugin.watchPosition).not.toHaveBeenCalled();
	});

	it('location switched off, at the check or at the request, reports off', async () => {
		plugin.checkPermissions.mockRejectedValueOnce(gloc(7));
		watch(true);
		await settle();
		expect(problems).toEqual(['off']);
		expect(plugin.requestPermissions).not.toHaveBeenCalled();
		plugin.checkPermissions.mockResolvedValue(PROMPT);
		plugin.requestPermissions.mockRejectedValueOnce(gloc(7));
		watch(true);
		await settle();
		expect(problems).toEqual(['off', 'off']);
		expect(plugin.watchPosition).not.toHaveBeenCalled();
	});
});

describe('nativeSource while a permission dialog is open', () => {
	// The dialog may hide the page: the first watch is stopped and another started with ask false.
	it('a watch resumed under the dialog waits for its answer, and gets the grant', async () => {
		const answer = deferred<unknown>();
		plugin.checkPermissions.mockResolvedValue(PROMPT);
		plugin.requestPermissions.mockReturnValue(answer.promise);
		const stopFirst = watch(true);
		await settle();
		stopFirst();
		watch(false);
		await settle();
		expect(problems).toEqual([]);
		answer.resolve(FINE);
		await settle();
		expect(problems).toEqual([]);
		expect(plugin.requestPermissions).toHaveBeenCalledTimes(1);
		expect(plugin.watchPosition).toHaveBeenCalledTimes(1);
		report()(position);
		expect(fixes).toHaveLength(1);
	});

	it('a check sent under the dialog and answered after it still gives the grant', async () => {
		const answer = deferred<unknown>();
		const check = deferred<unknown>();
		plugin.checkPermissions.mockResolvedValueOnce(PROMPT).mockReturnValueOnce(check.promise);
		plugin.requestPermissions.mockReturnValue(answer.promise);
		const stopFirst = watch(true);
		await settle();
		stopFirst();
		watch(false);
		answer.resolve(FINE);
		await settle();
		check.resolve(PROMPT); // read before the grant landed
		await settle();
		expect(problems).toEqual([]);
		expect(plugin.watchPosition).toHaveBeenCalledTimes(1);
	});

	it('a denial settles the resumed watch, and nobody asks again', async () => {
		const answer = deferred<unknown>();
		plugin.checkPermissions.mockResolvedValue(PROMPT);
		plugin.requestPermissions.mockReturnValue(answer.promise);
		const stopFirst = watch(true);
		await settle();
		stopFirst();
		watch(false);
		watch(true); // even another tap joins the open dialog
		await settle();
		answer.resolve(RATIONALE);
		await settle();
		expect(problems).toEqual(['denied', 'denied']);
		expect(plugin.requestPermissions).toHaveBeenCalledTimes(1);
		expect(plugin.watchPosition).not.toHaveBeenCalled();
	});

	it('once answered, the next tap may ask again', async () => {
		plugin.checkPermissions.mockResolvedValue(RATIONALE);
		plugin.requestPermissions.mockResolvedValue(RATIONALE);
		watch(true);
		await settle();
		watch(true);
		await settle();
		expect(plugin.requestPermissions).toHaveBeenCalledTimes(2);
	});
});

describe('nativeSource fixes and errors', () => {
	it('a fix maps lon, lat, accuracy, at and its height above the sea', async () => {
		watch(true);
		await settle();
		report()(position);
		expect(fixes).toEqual([{ lon: 18.4, lat: -33.9, accuracy: 12, at: 1234, altM: 272 }]);
	});

	it.each([
		[3, 'denied'],
		[7, 'off'],
		[9, 'off'],
		[2, 'unavailable']
	] as const)('codes 0003/0007/0009/0002 map to denied/off/off/unavailable (%i)', async (code, problem) => {
		const stop = watch(true);
		await settle();
		report()(null, gloc(code));
		expect(problems).toEqual([problem]);
		stop();
	});

	// The plugin gives up on a watch with no fix by its timeout (10 s unless told), and a watch whose
	// first answer is an error is never heard from again. A cold GPS in the mountains takes longer.
	it('gives a cold GPS longer than the plugin does, and still hears every 10 s', async () => {
		watch(true);
		await settle();
		expect(plugin.watchPosition.mock.calls[0][0]).toMatchObject({ timeout: 120_000, interval: 10_000 });
	});

	it('unavailable is tried again, without asking', async () => {
		const stop = watch(true);
		await settle();
		report()(null, gloc(10));
		expect(problems).toEqual(['unavailable']);
		await settle();
		expect(plugin.clearWatch).toHaveBeenCalledWith({ id: 'w1' });
		plugin.watchPosition.mockResolvedValue('w2');
		await vi.advanceTimersByTimeAsync(5000);
		expect(plugin.watchPosition).toHaveBeenCalledTimes(2);
		report(1)(position);
		expect(fixes).toHaveLength(1);
		report(0)({ ...position, timestamp: 1 }); // the old watch is over
		expect(fixes).toHaveLength(1);
		plugin.clearWatch.mockClear();
		stop();
		await settle();
		expect(plugin.clearWatch.mock.calls).toEqual([[{ id: 'w2' }]]);
		expect(plugin.requestPermissions).not.toHaveBeenCalled();
	});

	it('the retry settles permission first: location switched off since reports off', async () => {
		watch(true);
		await settle();
		report()(null, gloc(10));
		plugin.checkPermissions.mockRejectedValue(gloc(7));
		await vi.advanceTimersByTimeAsync(5000);
		expect(problems).toEqual(['unavailable', 'off']);
		expect(plugin.watchPosition).toHaveBeenCalledTimes(1);
	});

	it('the retry never asks, even after a tap that could', async () => {
		watch(true);
		await settle();
		report()(null, gloc(10));
		plugin.checkPermissions.mockResolvedValue(PROMPT); // "Only this time" has run out
		await vi.advanceTimersByTimeAsync(5000);
		expect(problems).toEqual(['unavailable', 'denied']);
		expect(plugin.requestPermissions).not.toHaveBeenCalled();
	});

	it('a stop before the retry leaves nothing to retry', async () => {
		const stop = watch(true);
		await settle();
		report()(null, gloc(10));
		stop();
		await vi.advanceTimersByTimeAsync(60_000);
		expect(plugin.watchPosition).toHaveBeenCalledTimes(1);
	});

	// The plugin says nothing when location is switched off under a running watch, as from the quick
	// settings, which don't hide the page. "On route" must not stay up beside it.
	it('location switched off under a watch is noticed once the fixes stop', async () => {
		watch(true);
		await settle();
		report()(position);
		plugin.checkPermissions.mockRejectedValue(gloc(7));
		await vi.advanceTimersByTimeAsync(20_000);
		report()(position);
		await vi.advanceTimersByTimeAsync(29_000);
		expect(problems).toEqual([]);
		await vi.advanceTimersByTimeAsync(1000);
		expect(problems).toEqual(['off']);
		expect(plugin.requestPermissions).not.toHaveBeenCalled();
		await settle();
		expect(plugin.clearWatch).toHaveBeenCalledWith({ id: 'w1' });
		expect(vi.getTimerCount()).toBe(0);
	});

	it('fixes that stop with location still on are looked into once, and again after the next fix', async () => {
		const stop = watch(true);
		await settle();
		report()(position);
		plugin.checkPermissions.mockClear();
		await vi.advanceTimersByTimeAsync(300_000);
		expect(plugin.checkPermissions).toHaveBeenCalledTimes(1);
		expect(vi.getTimerCount()).toBe(0);
		expect(problems).toEqual([]);
		report()(position);
		expect(fixes).toHaveLength(2);
		expect(plugin.watchPosition).toHaveBeenCalledTimes(1);
		const check = deferred<unknown>();
		plugin.checkPermissions.mockReturnValue(check.promise);
		await vi.advanceTimersByTimeAsync(300_000);
		expect(plugin.checkPermissions).toHaveBeenCalledTimes(2);
		stop();
		check.reject(gloc(7));
		await settle();
		expect(problems).toEqual([]);
		expect(vi.getTimerCount()).toBe(0);
	});

	it('a watch that never gets a fix is looked into once', async () => {
		watch(true);
		await settle();
		plugin.checkPermissions.mockClear();
		await vi.advanceTimersByTimeAsync(300_000);
		expect(plugin.checkPermissions).toHaveBeenCalledTimes(1);
		expect(vi.getTimerCount()).toBe(0);
	});

	it('a watch that cannot start, and a check that fails, are unavailable and tried again', async () => {
		plugin.watchPosition.mockRejectedValueOnce(new Error('no plugin'));
		watch(true);
		await settle();
		expect(problems).toEqual(['unavailable']);
		plugin.checkPermissions.mockRejectedValueOnce(new Error('bridge'));
		await vi.advanceTimersByTimeAsync(5000);
		expect(problems).toEqual(['unavailable', 'unavailable']);
		await vi.advanceTimersByTimeAsync(5000);
		expect(plugin.watchPosition).toHaveBeenCalledTimes(2);
	});
});

describe('nativeSource stop', () => {
	it('stop before permissions resolve never watches', async () => {
		const check = deferred<unknown>();
		plugin.checkPermissions.mockReturnValue(check.promise);
		const stop = watch(true);
		stop();
		check.resolve(FINE);
		await settle();
		expect(plugin.watchPosition).not.toHaveBeenCalled();
	});

	it('stop before the check resolves never asks', async () => {
		const check = deferred<unknown>();
		plugin.checkPermissions.mockReturnValue(check.promise);
		const stop = watch(true);
		stop();
		check.resolve(PROMPT);
		await settle();
		expect(plugin.requestPermissions).not.toHaveBeenCalled();
		expect(problems).toEqual([]);
	});

	it('stop while the dialog is open never watches and reports nothing', async () => {
		const answer = deferred<unknown>();
		plugin.checkPermissions.mockResolvedValue(PROMPT);
		plugin.requestPermissions.mockReturnValue(answer.promise);
		const stop = watch(true);
		await settle();
		stop();
		answer.resolve(FINE);
		await settle();
		expect(plugin.watchPosition).not.toHaveBeenCalled();
		expect(problems).toEqual([]);
	});

	it('stop before the id resolves clears that id when it does', async () => {
		const id = deferred<string>();
		plugin.watchPosition.mockReturnValue(id.promise);
		const stop = watch(true);
		await settle();
		stop();
		await settle();
		expect(plugin.clearWatch).not.toHaveBeenCalled();
		id.resolve('late');
		await settle();
		expect(plugin.clearWatch.mock.calls).toEqual([[{ id: 'late' }]]);
	});

	it('stop after clears the id once', async () => {
		const stop = watch(true);
		await settle();
		stop();
		stop();
		await settle();
		expect(plugin.clearWatch.mock.calls).toEqual([[{ id: 'w1' }]]);
	});

	// Cleared before the native side registered its request, the plugin says "not found" and the
	// GPS starts anyway; it would run until the next fix.
	it('an id the plugin does not know yet is cleared again until it does', async () => {
		plugin.clearWatch.mockRejectedValueOnce(gloc(12)).mockRejectedValueOnce(gloc(12));
		const stop = watch(true);
		await settle();
		stop();
		await vi.advanceTimersByTimeAsync(60_000);
		expect(plugin.clearWatch.mock.calls).toEqual([[{ id: 'w1' }], [{ id: 'w1' }], [{ id: 'w1' }]]);
	});

	it('a clear that never works gives up quietly', async () => {
		plugin.clearWatch.mockRejectedValue(gloc(12));
		const stop = watch(true);
		await settle();
		stop();
		await vi.advanceTimersByTimeAsync(600_000);
		const n = plugin.clearWatch.mock.calls.length;
		expect(n).toBeGreaterThan(1);
		expect(n).toBeLessThan(20);
		expect(vi.getTimerCount()).toBe(0);
	});

	it('a fix after stop is ignored', async () => {
		const stop = watch(true);
		await settle();
		stop();
		report()(position);
		report()(null, gloc(3));
		expect(fixes).toEqual([]);
		expect(problems).toEqual([]);
	});
});
