/**
 * Invite links open the app (Android App Links, see AndroidManifest.xml). The phone hands the
 * app any address the manifest claims; this decides which of them it will act on. It is a
 * security boundary: whatever a hostile page or message links to, the app navigates only to
 * /f with a well-formed token, never anywhere else. Pure, so it is tested without Capacitor.
 */

const HOST = 'spoorsny.app';
const FRAGMENT = /^#t=[A-Za-z0-9_-]{20,100}$/;

/** `https://spoorsny.app/f#t=<token>` becomes `/f#t=<token>`; every other address is null. */
export function pathForLink(url: string): string | null {
	let u: URL;
	try {
		u = new URL(url);
	} catch {
		return null;
	}
	if (u.protocol !== 'https:' || u.host !== HOST) return null;
	if (u.username || u.password || u.search) return null;
	if (u.pathname !== '/f' && u.pathname !== '/f/') return null;
	if (!FRAGMENT.test(u.hash)) return null;
	return `/f${u.hash}`;
}
