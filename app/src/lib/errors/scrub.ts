/**
 * What is taken out of an error report before it leaves the phone: positions, emails, account ids,
 * addresses, track and note text, and anything in a URL beyond its route pattern.
 */

/** Keys whose values are removed wherever they appear in an event or breadcrumb. */
export const DROPPED_KEYS: string[] = [
	'gpx', 'notes', 'description', 'text', 'track', 'points', 'lat', 'lon', 'coords', 'email', 'userId'
];

// Other names the same things go by. Compared in lower case, as DROPPED_KEYS is.
const DROPPED = new Set(
	[
		...DROPPED_KEYS,
		'lng', 'latitude', 'longitude', 'coordinates', 'position', 'center', 'bounds',
		'user', 'user_id', 'accountId', 'account_id', 'ip', 'ip_address', 'displayName',
		'password', 'token', 'accessToken', 'refreshToken', 'authorization', 'cookie',
		'purchaseToken', 'receipt', 'reference', 'orderId', 'transactionId', 'signature', 'testerCode',
		'body', 'arguments', 'query_string', 'http.query', 'http.fragment'
	].map((k) => k.toLowerCase())
);

// Random hex that means nothing about anyone, and that the digit rule would otherwise spoil.
const KEPT = new Set(['trace_id', 'span_id', 'parent_span_id']);
const URL_KEYS = new Set(['url', 'from', 'to']);
// A leading slash, a scheme, or one unbroken word with a slash in it.
const LOOKS_LIKE_URL = /^(?:\/|(?:https?|capacitor|content|file):\/\/|(?:blob|data):|[^\s/]*\/\S*$)/i;

const SIGNED = String.raw`-?\d{1,3}\.\d`;
const PAIRS = [
	// Two decimals with a comma between, as a position is usually written.
	new RegExp(String.raw`(?<![\d.])${SIGNED}{2,}\s*[,;]\s*${SIGNED}{2,}`, 'g'),
	// South African latitudes are negative, so one decimal place is enough beside a minus sign.
	new RegExp(String.raw`(?<![\d.])(?:-\d{1,3}\.\d+\s*,\s*${SIGNED}*|${SIGNED}+\s*,\s*-\d{1,3}\.\d+)`, 'g'),
	// Space separated, as in WKT.
	new RegExp(String.raw`(?<![\d.])${SIGNED}{4,}\s+${SIGNED}{4,}`, 'g')
];
// A key that is, or ends in, one of these: lat, start_lat, startLat. Not the end of 'colon' or 'flat'.
const KEY_END =
	'(?:(?<![A-Za-z])(?:[Ll]atitude|[Ll]ongitude|[Ll]at|[Ll]on|[Ll]ng|LATITUDE|LONGITUDE|LAT|LON|LNG)' +
	'|(?<=[a-z0-9])(?:Latitude|Longitude|Lat|Lon|Lng))(?![a-z])';
const KEYED = new RegExp(String.raw`(${KEY_END})(["']?(?:\s*[=:]\s*|\s+)["']?)-?\d+(?:\.\d+)?`, 'g');
const POSITION_KEY = new RegExp(`${KEY_END}$`);
// Four decimals on both sides, so that dates, sizes and tile paths are left alone.
const SLASHED = /(?<![\d.])-?\d{1,3}\.\d{4,}(?:\/|%2C)-?\d{1,3}\.\d{4,}/gi;
// A latitude on its own, in South Africa's band (22 to 35 south), as when its partner is NaN.
const LONE_LATITUDE = /(?<![\w.])-(?:2[2-9]|3[0-5])\.\d+/g;
const DEGREES = /(?<![\d.])-?\d{1,3}\.\d+\s*°\s*[NSEW](?![a-z])/gi;
// Bounded as real addresses are, which also keeps the search from going quadratic.
const EMAIL = /[\w.+-]{1,64}(?:@|%40)[\w-]{1,63}(?:\.[\w-]{1,63}){1,8}/g;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const IPV4 = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/g;
// All eight groups, or a '::' shortening; times and line:column have neither.
const IPV6 =
	/(?<![\w:])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{0,4}::(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{0,4})(?![\w:])/gi;
const SECRET = /\b(token|accessToken|refreshToken|password|invite)=(?!\[)[^&\s"']+/gi;
// What a shop knows a purchase by: Google's purchase tokens and order numbers, Paystack's codes, and either side's keys.
const PURCHASE =
	/\b[a-z]{10,}\.AO-J1[\w-]*|\bGPA\.[\d-]+(?:\.\.\d+)?|\b(?:SUB|CUS|AUTH|PLN)_\w+|\b(?:sk|pk|goog|whsec)_\w{8,}/g;
const PURCHASE_KEYED =
	/\b(purchase_?token|receipt|reference|order_?id|transaction_?id|tester_?code)(["']?\s*[=:]\s*["']?)(?!\[)[^&\s"',;}]+/gi;
const BEARER = /\bBearer\s+[\w.~+/=-]+/g;
const LONG_NUMBER = /\d{7,}/g;

// No report needs more of a string than this, and the patterns below slow down badly on long ones.
const MAX_LENGTH = 4000;

/** The start of a long string, cut where no half position, address or id is left behind. */
function bounded(s: string): string {
	if (s.length <= MAX_LENGTH) return s;
	let end = MAX_LENGTH;
	while (end > 0 && !/[\s"'&;,|]/.test(s[end - 1])) end--;
	// The cut may have parted a latitude from its longitude.
	const head = s.slice(0, end).replace(/(?:-?\d{1,3}\.\d{1,20}°?[\s,;&|"']{0,4}[NSEW]?[\s,;]{0,4}){1,4}$/, '');
	return `${head}[cut]`;
}

function scrubValues(input: string): string {
	const s = bounded(input);
	let out = s.replace(EMAIL, '[email]').replace(UUID, '[id]');
	// Pairs first: a key would take only the first number and leave the second unrecognised.
	for (const pair of [DEGREES, SLASHED, ...PAIRS]) out = out.replace(pair, '[position]');
	out = out.replace(KEYED, '$1$2[position]');
	return out
		.replace(IPV4, '[ip]')
		.replace(IPV6, (m) => (m === '::' ? m : '[ip]'))
		.replace(BEARER, 'Bearer [token]')
		.replace(PURCHASE, '[purchase]')
		.replace(PURCHASE_KEYED, '$1$2[purchase]')
		.replace(SECRET, '$1=[token]')
		.replace(LONG_NUMBER, '[number]');
}

// The segment after one of these names a particular thing, unless it is one of the fixed words.
const AFTER: Record<string, string> = {
	route: '[id]', routes: '[id]', hike: '[id]', hikes: '[id]', tracks: '[id]', reports: '[id]',
	'content-reports': '[id]', friends: '[id]', requests: '[id]', blocks: '[id]', f: '[code]', 'tester-codes': '[code]'
};
const FIXED = new Set(['requests', 'invites', 'mine']);

/** The path of a URL with ids replaced; the origin, query and hash are dropped. */
export function routePattern(url: string): string {
	let parsed: URL;
	try {
		// Parsing a very long string is itself slow.
		parsed = new URL(bounded(url), 'https://relative.invalid/');
	} catch {
		return '[url]';
	}
	// blob:, data:, content: and the like carry content or file names.
	if (!['http:', 'https:', 'capacitor:'].includes(parsed.protocol)) return '[url]';

	const parts = parsed.pathname.split('/');
	const path = parts
		.map((part, i) => {
			if (!part) return part;
			let plain = part;
			try {
				plain = decodeURIComponent(part);
			} catch {
				// Not valid encoding: scrub it as it stands.
			}
			const named = AFTER[parts[i - 1]];
			if (named && !FIXED.has(plain)) return named;
			// A recording's file name is the walker's own words.
			if (/\.gpx$/i.test(plain)) return '[file]';
			// Numbers on their own are record ids or map tile addresses.
			if (/^\d+(\.[a-z]\w*)?$/i.test(plain)) return plain.replace(/^\d+/, '[id]');
			const clean = scrubValues(plain);
			return clean === plain ? part : clean;
		})
		.join('/');
	// A position can also be spread over two segments, so those go before a latitude on its own.
	return path.replace(SLASHED, '[position]').replace(LONE_LATITUDE, '[position]');
}

const ABSOLUTE = /\b(?:(?:blob:)?(?:https?|capacitor):\/\/|(?:content|file):\/\/|data:[\w/+.-]*[;,])[^\s"'<>)]*/gi;
const RELATIVE = /(?<![\w\]/.])(?<!::)\/(?!\/)[\w.~%@+,;=:-]+(?:\/[\w.~%@+,;=:-]*)*(?:[?#][^\s"'<>)]*)?/g;

// The elements of a GPX file. Any of these starts text that may be a walk's name or notes.
const GPX_TAG = /<\/?(?:\?xml|gpx|trk\w*|rte\w*|wpt|name|desc|cmt|metadata|ele|time)\b/i;

/** Cuts a string at the first piece of a GPX file or other markup in it. */
function cutMarkup(s: string): string {
	const gpx = GPX_TAG.exec(s);
	// A closing tag first means the text before it is file content too.
	if (gpx?.[0].startsWith('</')) return '[text]';
	const text = gpx ? `${s.slice(0, gpx.index)}[text]` : s;
	return bounded(text).replace(/<([A-Za-z][\w:-]*)(?=[\s/>])[\s\S]*?<\/\1\s*>[\s\S]*/, '[text]');
}

/** Free text made safe: URLs reduced to patterns, and everything personal replaced. */
export function scrubText(s: string): string {
	// A parse error quotes what it was reading, which may be a note or a recording.
	if (/is not valid JSON/.test(s)) return '[unreadable data] is not valid JSON';
	const out = cutMarkup(s)
		.replace(ABSOLUTE, routePattern)
		.replace(RELATIVE, routePattern);
	// Last, so that it never takes half of a pair and leaves the longitude.
	return scrubValues(out).replace(LONE_LATITUDE, '[position]');
}

/** A copy of any value with dropped keys removed and every string scrubbed. */
function clean(value: unknown, seen = new Set<object>()): unknown {
	if (typeof value === 'string') return scrubText(value);
	// A lone coordinate, under whatever name.
	if (typeof value === 'number' && Math.abs(value) <= 180 && /\.\d{4,}/.test(String(value))) {
		return '[position]';
	}
	if (value === null || typeof value !== 'object') return value;
	if (seen.has(value)) return '[circular]';
	// [lon, lat] or [lon, lat, height] as numbers.
	if (
		Array.isArray(value) &&
		(value.length === 2 || value.length === 3) &&
		value.every((n) => typeof n === 'number') &&
		value.slice(0, 2).every((n) => Math.abs(n) <= 180 && /\.\d{3,}/.test(String(n)))
	) {
		return '[position]';
	}
	seen.add(value);
	const out = Array.isArray(value)
		? value.map((v) => clean(v, seen))
		: Object.fromEntries(
				Object.entries(value)
					.filter(([k]) => !DROPPED.has(k.toLowerCase()) && !POSITION_KEY.test(k))
					.map(([k, v]) => {
						if (KEPT.has(k)) return [k, v];
						if (URL_KEYS.has(k) && typeof v === 'string' && LOOKS_LIKE_URL.test(v)) {
							return [k, routePattern(v)];
						}
						return [k, clean(v, seen)];
					})
			);
	seen.delete(value);
	return out;
}

type Frame = { filename?: string; abs_path?: string; vars?: unknown };
type ExceptionValue = { value?: string; stacktrace?: { frames?: Frame[] }; mechanism?: unknown };

// File paths stay whole, so that source maps still match them.
function cleanFrame({ vars: _vars, ...frame }: Frame): Frame {
	for (const key of ['filename', 'abs_path'] as const) {
		const path = frame[key];
		if (path) frame[key] = path.replace(/[?#].*$/, '');
	}
	return frame;
}

function cleanException(v: ExceptionValue): ExceptionValue {
	const out = { ...v };
	if (out.value !== undefined) out.value = scrubText(out.value);
	if (out.mechanism) out.mechanism = clean(out.mechanism);
	if (out.stacktrace?.frames) {
		out.stacktrace = { ...out.stacktrace, frames: out.stacktrace.frames.map(cleanFrame) };
	}
	return out;
}

/** A safe copy of a breadcrumb, or null when it should not be kept. */
export function scrubBreadcrumb<B extends { message?: string; data?: Record<string, unknown> }>(
	b: B
): B | null {
	try {
		const { category } = b as { category?: string };
		// Console arguments can be any object the app holds, stringified past recognising.
		if (category === 'console') return null;
		const out = { ...b };
		if (out.message !== undefined) {
			let message = out.message;
			// Click selectors carry labels, which name tracks and people.
			if (category?.startsWith('ui.')) {
				message = message.replace(/\[(aria-label|title|alt|name)="[\s\S]*?"\]/g, '');
			}
			out.message = scrubText(message);
		}
		if (out.data) out.data = clean(out.data) as Record<string, unknown>;
		return out;
	} catch {
		return null;
	}
}

/** A safe copy of an event, or null when it cannot be made safe and must not be sent. */
export function scrubEvent<
	E extends {
		message?: string;
		request?: { url?: string };
		extra?: Record<string, unknown>;
		contexts?: Record<string, unknown>;
		exception?: { values?: { value?: string }[] };
		user?: unknown;
	}
>(e: E): E | null {
	try {
		const out: Record<string, unknown> = { ...e };
		delete out.user;
		delete out.server_name;

		if (e.message !== undefined) out.message = scrubText(e.message);
		if (e.request) {
			// Only the page and the browser: headers, query and body can hold anything.
			const { url, headers } = e.request as { url?: string; headers?: Record<string, string> };
			const agent = headers?.['User-Agent'];
			out.request = {
				...(url !== undefined && { url: routePattern(url) }),
				...(agent !== undefined && { headers: { 'User-Agent': agent } })
			};
		}
		if (typeof out.transaction === 'string') out.transaction = routePattern(out.transaction);
		for (const key of ['extra', 'contexts', 'tags', 'fingerprint']) {
			if (out[key]) out[key] = clean(out[key]);
		}
		if (out.logentry) {
			const { message } = out.logentry as { message?: string };
			out.logentry = message === undefined ? {} : { message: scrubText(message) };
		}
		if (e.exception?.values) {
			out.exception = { ...e.exception, values: e.exception.values.map(cleanException) };
		}
		if (Array.isArray(out.breadcrumbs)) {
			out.breadcrumbs = out.breadcrumbs.map(scrubBreadcrumb).filter((b) => b !== null);
		}
		return out as E;
	} catch {
		return null;
	}
}
