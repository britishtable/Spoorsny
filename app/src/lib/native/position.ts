import { Geolocation, type PermissionStatus, type PositionOptions } from '@capacitor/geolocation';
import { seaHeight, type PositionProblem, type PositionSource } from '../position/source';
import { get } from 'svelte/store';
import { batterySaver, liveIntervalMs } from '../map/power';

// The plugin ends a watch that has no fix by `timeout`, 10 s unless told: less than a cold GPS
// needs in the mountains, and starting over would throw away what it had heard. `interval` is the
// plugin's default spelt out, because unset it follows `timeout`.
const OPTIONS: PositionOptions = {
	enableHighAccuracy: true,
	maximumAge: 5000,
	timeout: 120_000,
	interval: 10_000
};
const RETRY_MS = 5000;
const SILENCE_MS = 30_000;
const CLEAR_RETRY_MS = 1000;
const CLEAR_TRIES = 5;

function problemOf(e: unknown): PositionProblem {
	switch ((e as { code?: unknown } | null)?.code) {
		case 'OS-PLUG-GLOC-0003':
			return 'denied';
		case 'OS-PLUG-GLOC-0007':
		case 'OS-PLUG-GLOC-0009':
			return 'off';
		default:
			return 'unavailable';
	}
}

/**
 * Ends a native watch. Cleared before the native side has registered its location request, the
 * plugin answers "not found" and then starts the GPS all the same. So an id it doesn't know is
 * cleared again. If the tries run out, the watch ends at its next fix or at the 120 s timeout.
 */
function clear(id: string, tries = CLEAR_TRIES): void {
	Geolocation.clearWatch({ id }).catch(() => {
		if (tries > 1) setTimeout(() => clear(id, tries - 1), CLEAR_RETRY_MS);
	});
}

// The one permission dialog, while it is open. It may hide the page, and then the watch that comes
// with the return to view must take the dialog's answer rather than a check that ran before it.
let dialog: Promise<PermissionStatus> | null = null;

function openDialog(): Promise<PermissionStatus> {
	const asked = Geolocation.requestPermissions({ permissions: ['location'] });
	dialog = asked;
	const closed = () => {
		dialog = null;
	};
	asked.then(closed, closed);
	return asked;
}

/** Fixes from the phone's own location, through Capacitor. Used only by the Android app. */
export const nativeSource: PositionSource = {
	watch(onFix, onError, ask) {
		// Checked after every await and in every callback: nothing happens for a stopped watch.
		let stopped = false;
		let id: Promise<string> | null = null;
		// Either the wait to try again, or the wait for a fix from the watch that is running.
		let timer: ReturnType<typeof setTimeout> | undefined;

		/** Why there can be no fixes, or null when there can. */
		async function permission(mayAsk: boolean): Promise<PositionProblem | null> {
			const before = dialog;
			let status = await Geolocation.checkPermissions();
			if (status.location !== 'granted') {
				const open = before ?? dialog;
				if (open) status = await open;
				else if (mayAsk && !stopped) status = await openDialog();
			}
			if (status.location === 'granted') return null;
			return status.coarseLocation === 'granted' ? 'approximate' : 'denied';
		}

		function endNativeWatch(): void {
			// An id that has not arrived yet is cleared when it does.
			id?.then((known) => clear(known), () => {});
			id = null;
		}

		function failed(problem: PositionProblem): void {
			endNativeWatch();
			clearTimeout(timer);
			// A native watch that errors before its first fix reports nothing ever again, and only
			// 'unavailable' is said to keep trying. The store ends the watch for the others.
			if (problem === 'unavailable') timer = setTimeout(() => void begin(false), RETRY_MS);
			onError(problem);
		}

		/**
		 * The plugin says nothing when location is switched off under a running watch, as the quick
		 * settings can without hiding the page. So when the fixes stop, look: once for the watch's
		 * start and once for each fix, because looking again and again would be a polling loop.
		 */
		function expectFix(): void {
			clearTimeout(timer);
			const expected = id;
			timer = setTimeout(async () => {
				const problem = await permission(false).catch(problemOf);
				if (stopped || id !== expected) return;
				if (problem && problem !== 'unavailable') failed(problem);
			}, SILENCE_MS);
		}

		async function begin(mayAsk: boolean): Promise<void> {
			// Always first: watchPosition would itself ask for a permission it lacked.
			const problem = await permission(mayAsk).catch(problemOf);
			if (stopped) return;
			if (problem) return failed(problem);
			// The battery saver's interval, read when the watch starts.
			const mine = Geolocation.watchPosition({ ...OPTIONS, interval: liveIntervalMs(get(batterySaver)) }, (p, err) => {
				if (stopped || id !== mine) return;
				if (err) failed(problemOf(err));
				else if (p) {
					expectFix();
					onFix({
						lon: p.coords.longitude,
						lat: p.coords.latitude,
						accuracy: p.coords.accuracy,
						at: p.timestamp,
						...seaHeight(p.coords, true)
					});
				}
			});
			id = mine;
			expectFix();
			mine.catch((e) => {
				if (!stopped && id === mine) failed(problemOf(e));
			});
		}

		void begin(ask);
		return () => {
			if (stopped) return;
			stopped = true;
			clearTimeout(timer);
			endNativeWatch();
		};
	}
};
