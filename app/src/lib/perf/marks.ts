import { NATIVE } from '$lib/native/flag';
import type { TrackRecorderPlugin } from '$lib/native/track-recorder-plugin';

interface Deps {
	native: boolean;
	recorder: Pick<TrackRecorderPlugin, 'mark'> & { status(): Promise<{ recording: boolean }> };
	debug: () => boolean;
	/** Ms since navigation start, as performance.now() counts it. */
	now: () => number;
}

export function createMarks({ native, recorder, debug, now }: Deps) {
	const seen = new Set<string>();
	/** Notes, the first time only in this page load, when `name` was reached. Never throws. */
	return async function markOnce(name: string): Promise<void> {
		if (seen.has(name)) return;
		seen.add(name);
		const ms = Math.round(now());
		try {
			const flagged = debug();
			if (!native) {
				if (flagged) console.debug(`mark ${name} ${ms}`);
				return;
			}
			if (flagged || (await recorder.status()).recording) await recorder.mark({ name, ms });
		} catch {
			// A measurement must never get in the way of the page.
		}
	};
}

/** localStorage 'spoorsny.perfMarks' = '1' sends marks without a recording. */
function debugFlag(): boolean {
	try {
		return localStorage.getItem('spoorsny.perfMarks') === '1';
	} catch {
		return false;
	}
}

/** The plugin is loaded only in the app, so that the web build has no Capacitor in it. */
async function plugin() {
	if (NATIVE) return import('$lib/native/track-recorder-plugin');
	throw new Error('no recorder on the web');
}

export const markOnce = createMarks({
	native: NATIVE,
	// Each call goes through the module: the plugin itself must not be awaited, as it answers to `then`.
	recorder: {
		status: async () => (await plugin()).TrackRecorder.status(),
		mark: async (options) => (await plugin()).TrackRecorder.mark(options)
	},
	debug: debugFlag,
	now: () => performance.now()
});
