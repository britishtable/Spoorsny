import type { TrackSource } from '../track/recorder';
import { MIN_STEP_M, type TrackPoint } from '../track/track';
import { TrackRecorder } from './track-recorder-plugin';

/**
 * The track as Android records it. A service there judges every fix and writes each new point
 * to the phone's storage itself, numbered in order; this page only reads them. So nothing is
 * lost while the page is frozen with the screen off, or after Android kills the app: whenever
 * the page is awake it asks for the points numbered after the last one it has.
 */

// The number of the last stored point handed to the recorder. From 0, so a freshly started
// app is given the whole stored track; the recorder's own rule drops what it already has.
let lastSeq = 0;
// One ask at a time, so overlapping asks cannot hand over the same point twice.
let asking: Promise<void> = Promise.resolve();

/** Hands over the stored points not given yet, while `wanted`. */
function take(onFix: (f: TrackPoint) => void, wanted: () => boolean = () => true): Promise<void> {
	asking = asking
		.then(async () => {
			const { points } = await TrackRecorder.pointsAfter({ seq: lastSeq });
			for (const p of points) {
				if (!wanted() || p.seq <= lastSeq) continue;
				lastSeq = p.seq;
				onFix({ lon: p.lon, lat: p.lat, at: p.at, accuracy: p.accuracy, alt: p.alt });
			}
		})
		.catch(() => {});
	return asking;
}

export const nativeTrackSource: TrackSource = {
	async start(onFix, onError, stepM = MIN_STEP_M, onStopped) {
		try {
			await TrackRecorder.start({ stepM });
		} catch (e) {
			const error = e as { code?: string; message?: string };
			onStopped?.();
			onError(
				error.code === 'NOT_AUTHORIZED'
					? "Location is off for Spoorsny, so the track can't record. Allow it in the phone's settings."
					: `The track couldn't start recording: ${error.message ?? 'the phone refused'}`,
				true
			);
			return async () => {};
		}

		let listening = true;
		const more = () => take(onFix, () => listening);
		// The page was frozen while the screen was off and heard nothing: catch up, and learn
		// whether the recording was stopped from its notification meanwhile.
		const woke = () => {
			if (document.visibilityState !== 'visible' || !listening) return;
			void more();
			void TrackRecorder.status().then((s) => {
				if (listening && !s.recording) onStopped?.();
			}, () => {});
		};

		const handles = await Promise.all([
			TrackRecorder.addListener('points', () => void more()),
			TrackRecorder.addListener('problem', (d) => onError(d.message, d.ended)),
			TrackRecorder.addListener('stopped', () => onStopped?.())
		]);
		document.addEventListener('visibilitychange', woke);
		void more();

		return async () => {
			listening = false;
			document.removeEventListener('visibilitychange', woke);
			await Promise.all(handles.map((h) => h.remove().catch(() => {})));
			await TrackRecorder.stop();
		};
	},

	catchUp(onFix) {
		return take(onFix);
	},

	async clear() {
		await asking;
		await TrackRecorder.clear();
		lastSeq = 0;
	},

	async setStep(m) {
		await TrackRecorder.setStep({ stepM: m });
	},

	async recording() {
		return (await TrackRecorder.status()).recording;
	}
};
