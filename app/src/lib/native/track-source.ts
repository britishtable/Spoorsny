import type { TrackSource } from '../track/recorder';
import { RECORD_STEP_M, type TrackPoint } from '../track/track';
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
	async start(onFix, onError, stepM = RECORD_STEP_M, onStopped) {
		let listening = true;
		// Being stopped from here: the recorder saying that it has stopped is then no news.
		let stopping = false;
		// Until the recorder has answered, a stop that gives no reason is the pause before, still on its way.
		let answered = false;
		let refused = false;
		const more = () => take(onFix, () => listening);
		// The page was frozen while the screen was off and heard nothing: catch up, and learn
		// whether the recording was stopped from its notification meanwhile.
		const woke = () => {
			if (document.visibilityState !== 'visible' || !listening) return;
			void more();
			void TrackRecorder.status().then((s) => {
				if (listening && !stopping && !s.recording) over();
			}, () => {});
		};

		// Stopped, and not from here: nothing more is to come from this start, and the next one listens for itself.
		// Points already asked for are still handed over.
		let ended = false;
		const over = () => {
			if (ended) return;
			ended = true;
			document.removeEventListener('visibilitychange', woke);
			void deafen();
			onStopped?.();
		};

		// Before it starts: the service can be turned away a moment after it was asked for, and what it
		// then says is said once. And one that could not be heard could not be stopped either.
		const adding = await Promise.allSettled([
			TrackRecorder.addListener('points', () => void more()),
			TrackRecorder.addListener('problem', (d) => {
				if (d.ended) refused = true;
				onError(d.message, d.ended);
			}),
			TrackRecorder.addListener('stopped', () => {
				if (!stopping && (answered || refused)) over();
			})
		]);
		const deafen = () => Promise.all(adding.map((a) => (a.status === 'fulfilled' ? a.value.remove().catch(() => {}) : undefined)));
		const failed = adding.find((a) => a.status === 'rejected');
		if (failed) {
			await deafen();
			throw failed.reason;
		}

		try {
			await TrackRecorder.start({ stepM });
		} catch (e) {
			await deafen();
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
		answered = true;
		// Turned away already.
		if (ended) return async () => {};
		document.addEventListener('visibilitychange', woke);
		void more();

		return async () => {
			stopping = true;
			try {
				await TrackRecorder.stop();
			} catch (e) {
				// It records on, so its points are still wanted.
				stopping = false;
				throw e;
			}
			listening = false;
			document.removeEventListener('visibilitychange', woke);
			await deafen();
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
