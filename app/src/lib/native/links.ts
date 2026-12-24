/**
 * Links that open the app (Android App Links, see AndroidManifest.xml): an invite, and the two
 * emailed ones, to confirm an address and to set a new password. The phone hands the app any
 * address the manifest claims; this decides which of them it will act on. It is a security
 * boundary: whatever a hostile page or message links to, the app navigates only to one of these
 * pages with a well-formed token, never anywhere else. Pure, so it is tested without Capacitor.
 */

const HOST = 'spoorsny.app';

/** Each page the app opens from outside, with the only fragment it accepts there. */
const PAGES: Record<string, RegExp> = {
	'/f': /^#t=[A-Za-z0-9_-]{20,100}$/,
	'/verify-email': /^#token=[A-Za-z0-9_-]{20,100}$/,
	'/reset-password': /^#token=[A-Za-z0-9_-]{20,100}$/
};

/** `https://spoorsny.app/f#t=<token>` becomes `/f#t=<token>`, and so for the emailed links; every other address is null. */
export function pathForLink(url: string): string | null {
	let u: URL;
	try {
		u = new URL(url);
	} catch {
		return null;
	}
	if (u.protocol !== 'https:' || u.host !== HOST) return null;
	if (u.username || u.password || u.search) return null;
	const page = u.pathname.length > 1 && u.pathname.endsWith('/') ? u.pathname.slice(0, -1) : u.pathname;
	if (!Object.hasOwn(PAGES, page) || !PAGES[page].test(u.hash)) return null;
	return `${page}${u.hash}`;
}
