import { fromEllipsoid } from '../hike/height';

export type Fix = {
	lon: number; lat: number; accuracy: number; at: number;
	/** Metres above the sea, when the phone gave a height it stands by. */
	altM?: number;
};

/** Worse than this, a phone's own measure of its height says nothing. */
const POOR_HEIGHT_M = 30;
/** The height of a browser's or the phone's position, above the sea; only Android counts it from the ellipsoid. */
export function seaHeight(c: { altitude?: number | null; altitudeAccuracy?: number | null }, android: boolean): { altM?: number } {
	if (c.altitude == null || (c.altitudeAccuracy != null && c.altitudeAccuracy > POOR_HEIGHT_M)) return {};
	return { altM: android ? fromEllipsoid(c.altitude) : c.altitude };
}

export type PositionProblem = 'denied' | 'approximate' | 'off' | 'unavailable' | 'insecure';
export type PositionSource = {
	/**
	 * Starts watching; returns a function that stops the watch. `ask` allows a permission dialog:
	 * only a hiker's own tap does. A browser asks as it sees fit and ignores it.
	 */
	watch(onFix: (f: Fix) => void, onError: (e: PositionProblem) => void, ask: boolean): () => void;
};

/** Browser geolocation. Touches window/navigator only when watch() is called. */
export const webSource = {
	watch(onFix, onError) {
		if (!window.isSecureContext || !navigator.geolocation) {
			onError('insecure');
			return () => {};
		}
		const id = navigator.geolocation.watchPosition(
			(p) =>
				onFix({
					lon: p.coords.longitude,
					lat: p.coords.latitude,
					accuracy: p.coords.accuracy,
					at: p.timestamp,
					...seaHeight(p.coords, /Android/.test(navigator.userAgent))
				}),
			(e) => onError(e.code === 1 ? 'denied' : 'unavailable'),
			{ enableHighAccuracy: true, maximumAge: 5000 }
		);
		return () => navigator.geolocation.clearWatch(id);
	}
} satisfies PositionSource;
