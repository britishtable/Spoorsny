import { describe, expect, it, vi } from 'vitest';
import { createMarks } from './marks';

function setup({ native = true, recording = true, debug = false, now = 1234.6 } = {}) {
	const recorder = {
		status: vi.fn(async () => ({ recording })),
		mark: vi.fn(async (_options: { name: string; ms: number }) => {})
	};
	const markOnce = createMarks({ native, recorder, debug: () => debug, now: () => now });
	return { markOnce, recorder };
}

describe('markOnce', () => {
	it('calls the plugin once per page load, with whole milliseconds', async () => {
		const { markOnce, recorder } = setup();
		await Promise.all([markOnce('map-first-idle'), markOnce('map-first-idle')]);
		await markOnce('map-first-idle');
		expect(recorder.mark.mock.calls).toEqual([[{ name: 'map-first-idle', ms: 1235 }]]);
	});

	it('sends each name separately', async () => {
		const { markOnce, recorder } = setup();
		await markOnce('map-style-loaded');
		await markOnce('map-first-idle');
		expect(recorder.mark).toHaveBeenCalledTimes(2);
	});

	it('sends nothing in the app while not recording', async () => {
		const { markOnce, recorder } = setup({ recording: false });
		await markOnce('map-first-idle');
		expect(recorder.mark).not.toHaveBeenCalled();
	});

	it('sends in the app without a recording when the debug flag is set', async () => {
		const { markOnce, recorder } = setup({ recording: false, debug: true });
		await markOnce('map-first-idle');
		expect(recorder.mark).toHaveBeenCalledOnce();
	});

	it('never touches the plugin on the web without the debug flag', async () => {
		const log = vi.spyOn(console, 'debug').mockImplementation(() => {});
		const { markOnce, recorder } = setup({ native: false });
		await markOnce('map-first-idle');
		expect(recorder.status).not.toHaveBeenCalled();
		expect(recorder.mark).not.toHaveBeenCalled();
		expect(log).not.toHaveBeenCalled();
		log.mockRestore();
	});

	it('only logs to the console on the web with the debug flag', async () => {
		const log = vi.spyOn(console, 'debug').mockImplementation(() => {});
		const { markOnce, recorder } = setup({ native: false, debug: true });
		await markOnce('map-first-idle');
		expect(recorder.mark).not.toHaveBeenCalled();
		expect(log).toHaveBeenCalledWith('mark map-first-idle 1235');
		log.mockRestore();
	});

	it('swallows plugin errors', async () => {
		const { markOnce, recorder } = setup();
		recorder.mark.mockRejectedValueOnce(new Error('no plugin'));
		await expect(markOnce('map-style-loaded')).resolves.toBeUndefined();
		recorder.status.mockRejectedValueOnce(new Error('no plugin'));
		await expect(markOnce('map-first-idle')).resolves.toBeUndefined();
	});
});
