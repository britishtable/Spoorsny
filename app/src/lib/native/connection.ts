import { Network } from '@capacitor/network';

/** What the phone is connected through. `unknown` when it will not say, or says something else. */
export type Connection = 'wifi' | 'cellular' | 'none' | 'unknown';

/**
 * Asked before a region is downloaded: Wi-Fi starts at once, mobile data (or not knowing) asks
 * first, and with no connection there is nothing to start.
 */
export async function connection(): Promise<Connection> {
	try {
		const s = await Network.getStatus();
		if (!s.connected || s.connectionType === 'none') return 'none';
		return s.connectionType === 'wifi' || s.connectionType === 'cellular' ? s.connectionType : 'unknown';
	} catch {
		return 'unknown';
	}
}

/** Calls `then` each time the connection changes; the answer stops it. */
export function onConnectionChange(then: () => void): () => void {
	const handle = Network.addListener('networkStatusChange', () => then());
	// A phone without the plugin says nothing: whoever needs to know asks as well.
	handle.catch(() => {});
	return () => void handle.then((h) => h.remove()).catch(() => {});
}
