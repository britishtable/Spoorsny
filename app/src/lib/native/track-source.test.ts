// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackPoint } from '../track/track';

type Handler = (data: { lastSeq?: number; message?: string; ended?: boolean }) => void;
const plugin = {
	stored: [] as { seq: number; at: number; lat: number; lon: number; accuracy: number; alt?: number }[],
	recording: false,
	handlers: {} as Record<string, Handler>,
	calls: [] as string[],
	startError: null as { code: string; message: string } | null,
	async start({ stepM }: { stepM: number }) {
		plugin.calls.push(`start ${stepM}`);
		if (plugin.startError) throw plugin.startError;
		plugin.recording = true;
	},
	async stop() { plugin.calls.push('stop'); plugin.recording = false; },
	async setStep({ stepM }: { stepM: number }) { plugin.calls.push(`step ${stepM}`); },
	async clear() { plugin.calls.push('clear'); plugin.stored = []; },
	async status() { return { recording: plugin.recording, count: plugin.stored.length, lastSeq: plugin.stored.length }; },
	async pointsAfter({ seq }: { seq: number }) {
		plugin.calls.push(`after ${seq}`);
		return { points: plugin.stored.filter((q) => q.seq > seq) };
	},
	async addListener(name: string, fn: Handler) {
		plugin.handlers[name] = fn;
		return { remove: async () => { delete plugin.handlers[name]; } };
	}
};
vi.mock('@capacitor/core', () => ({ registerPlugin: () => plugin }));

const stored = (seq: number) => ({ seq, at: seq * 1000, lat: -33.4 - seq * 0.001, lon: 19.3, accuracy: 5, ...(seq === 2 ? { alt: 900 } : {}) });
const settle = () => new Promise((r) => setTimeout(r, 0));
function view(state: 'visible' | 'hidden') {
	Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
	document.dispatchEvent(new Event('visibilitychange'));
}

let source: typeof import('./track-source').nativeTrackSource;
let got: TrackPoint[];
let errors: string[];
let ends: unknown[];
let stopped: number;
// Every started source is stopped after its test, or its listener on the document lives on.
let stops: (() => Promise<void>)[] = [];
const start = async (step?: number) => {
	const stop = await source.start((f) => got.push(f), (m, ended) => { errors.push(m); ends.push(ended); }, step, () => stopped++);
	stops.push(stop);
	return stop;
};
afterEach(async () => {
	for (const stop of stops) await stop();
	stops = [];
});

beforeEach(async () => {
	plugin.stored = [];
	plugin.recording = false;
	plugin.handlers = {};
	plugin.calls = [];
	plugin.startError = null;
	got = [];
	errors = [];
	ends = [];
	stopped = 0;
	vi.resetModules();
	source = (await import('./track-source')).nativeTrackSource;
});

describe('the Android recorder as the track source', () => {
	it('starts the recorder with the step and hands over everything already stored', async () => {
		plugin.stored = [stored(1), stored(2)];
		await start(40);
		await settle();
		expect(plugin.calls[0]).toBe('start 40');
		expect(got).toEqual([
			{ lon: 19.3, lat: stored(1).lat, at: 1000, accuracy: 5, alt: undefined },
			{ lon: 19.3, lat: stored(2).lat, at: 2000, accuracy: 5, alt: 900 }
		]);
	});

	it('takes new points when the recorder says there are some', async () => {
		await start();
		await settle();
		plugin.stored = [stored(1)];
		plugin.handlers.points({ lastSeq: 1 });
		await settle();
		expect(got.map((f) => f.at)).toEqual([1000]);
	});

	it('takes everything recorded while the page was frozen, when it comes back into view', async () => {
		await start();
		await settle();
		plugin.stored = [stored(1), stored(2), stored(3)]; // no event reached the frozen page
		view('visible');
		await settle();
		expect(got.map((f) => f.at)).toEqual([1000, 2000, 3000]);
	});

	it('never hands over the same point twice, however the asks overlap', async () => {
		plugin.stored = [stored(1), stored(2)];
		await start();
		plugin.handlers.points({ lastSeq: 2 });
		view('visible');
		plugin.handlers.points({ lastSeq: 2 });
		await settle();
		await settle();
		expect(got.map((f) => f.at)).toEqual([1000, 2000]);
		plugin.stored.push(stored(3));
		plugin.handlers.points({ lastSeq: 3 });
		await settle();
		expect(got.map((f) => f.at)).toEqual([1000, 2000, 3000]);
		expect(plugin.calls.at(-1)).toBe('after 2');
	});

	it('hears a refusal that comes before the recorder has answered', async () => {
		const real = plugin.start;
		plugin.start = async (o) => {
			await real(o);
			// The service is up and turned away before the page is told that it was asked for.
			plugin.recording = false;
			plugin.handlers.problem?.({ message: 'Location is off.', ended: true });
			plugin.handlers.stopped?.({});
		};
		await start().finally(() => (plugin.start = real));
		expect(errors).toEqual(['Location is off.']);
		expect(stopped).toBe(1);
	});

	it('takes a stop still on its way from the pause before for what it is', async () => {
		const real = plugin.start;
		plugin.start = async (o) => { plugin.handlers.stopped?.({}); await real(o); };
		await start().finally(() => (plugin.start = real));
		expect(stopped).toBe(0);
		plugin.handlers.stopped({});
		expect(stopped).toBe(1);
	});

	it('starts nothing that it could not hear from, and so could not stop', async () => {
		const real = plugin.addListener;
		plugin.addListener = async (name, fn) => {
			if (name === 'stopped') throw new Error('no listener');
			return real(name, fn);
		};
		await expect(start().finally(() => (plugin.addListener = real))).rejects.toThrow('no listener');
		expect(plugin.recording).toBe(false);
		expect(plugin.calls).toEqual([]);
		expect(Object.keys(plugin.handlers)).toEqual([]);
	});

	it('leaves no listener behind when it is refused', async () => {
		plugin.startError = { code: 'NOT_STARTED', message: 'x' };
		await start();
		expect(Object.keys(plugin.handlers)).toEqual([]);
	});

	it('says so in plain words when location is refused, and reports the recording as off', async () => {
		plugin.startError = { code: 'NOT_AUTHORIZED', message: 'x' };
		await start();
		expect(errors).toEqual(["Location is off for Spoorsny, so the track can't record. Allow it in the phone's settings."]);
		expect(stopped).toBe(1);
	});

	it('passes on a problem the recorder reports', async () => {
		await start();
		plugin.handlers.problem({ message: 'The phone has no GPS fix just now.', ended: false });
		plugin.handlers.problem({ message: 'Location is off.', ended: true });
		expect(errors).toEqual(['The phone has no GPS fix just now.', 'Location is off.']);
		expect(ends).toEqual([false, true]);
	});

	it('reports a recording stopped from the notification, and stops listening', async () => {
		await start();
		const old = plugin.handlers.stopped;
		plugin.recording = false;
		plugin.handlers.stopped({});
		await settle();
		expect(stopped).toBe(1);
		expect(Object.keys(plugin.handlers)).toEqual([]);
		// Resumed: neither what is left of the first start nor the page coming back into view says it is paused.
		await start();
		old({});
		plugin.recording = false;
		view('visible');
		await settle();
		expect(stopped).toBe(2);
	});

	it('learns of a stop it did not hear when the page next wakes, and once', async () => {
		await start();
		plugin.recording = false;
		view('visible');
		await settle();
		view('visible');
		await settle();
		expect(stopped).toBe(1);
		expect(Object.keys(plugin.handlers)).toEqual([]);
	});

	it('does not wait to hear from a recorder that was refused as it started', async () => {
		const real = plugin.start;
		plugin.start = async (o) => {
			await real(o);
			plugin.recording = false;
			plugin.handlers.problem({ message: 'x', ended: true });
			plugin.handlers.stopped({});
		};
		await start().finally(() => (plugin.start = real));
		view('visible');
		await settle();
		expect(stopped).toBe(1);
		expect(Object.keys(plugin.handlers)).toEqual([]);
	});

	it('hands over what was stored but not yet given, with the recorder off', async () => {
		plugin.stored = [stored(1), stored(2)];
		await source.catchUp!((f) => got.push(f));
		await source.catchUp!((f) => got.push(f));
		expect(got.map((f) => f.at)).toEqual([1000, 2000]);
		expect(plugin.calls).toEqual(['after 0', 'after 2']);
	});

	it('stops the recorder and stops listening', async () => {
		const stop = await start();
		await stop();
		expect(plugin.calls.at(-1)).toBe('stop');
		expect(Object.keys(plugin.handlers)).toEqual([]);
		plugin.stored = [stored(1)];
		view('visible');
		await settle();
		expect(got).toEqual([]);
	});

	it('goes on listening when the recorder could not be stopped', async () => {
		const stop = await start();
		const real = plugin.stop;
		plugin.stop = async () => { throw new Error('bridge gone'); };
		await expect(stop()).rejects.toThrow('bridge gone');
		plugin.stop = real;
		plugin.stored = [stored(1)];
		plugin.handlers.points({ lastSeq: 1 });
		await settle();
		expect(got.map((f) => f.at)).toEqual([1000]);
	});

	it('changes the step on the running recorder', async () => {
		await source.setStep!(40);
		expect(plugin.calls).toEqual(['step 40']);
	});

	it('clears the stored track and starts counting again from the first point', async () => {
		plugin.stored = [stored(1), stored(2)];
		await start();
		await settle();
		await source.clear!();
		plugin.stored = [stored(1)]; // the recorder numbers the new track from 1
		plugin.handlers.points({ lastSeq: 1 });
		await settle();
		expect(got.map((f) => f.at)).toEqual([1000, 2000, 1000]);
	});

	it('answers whether a recording is on', async () => {
		plugin.recording = true;
		expect(await source.recording!()).toBe(true);
	});
});
