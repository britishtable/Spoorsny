import { NATIVE } from '$lib/native/flag';

/** The website's own address: nowhere else is counted, so a test, a preview or the Android app never is. */
const SITE_HOST = 'spoorsny.app';
/** Cloudflare Web Analytics' public site token. It only names which site a visit is counted for. */
const TOKEN = '16133f6ddec44c86a1e645139ae2f70d';
const BEACON = 'https://static.cloudflareinsights.com/beacon.min.js';

/**
 * Counts visits to the website with Cloudflare Web Analytics: no cookie, nothing kept on the device.
 * The privacy page says so; change the two together.
 */
export function countVisits(): void {
	if (NATIVE || location.hostname !== SITE_HOST) return;
	if (document.querySelector('script[data-cf-beacon]')) return;
	const script = document.createElement('script');
	script.defer = true;
	script.src = BEACON;
	script.dataset.cfBeacon = JSON.stringify({ token: TOKEN });
	document.head.append(script);
}
