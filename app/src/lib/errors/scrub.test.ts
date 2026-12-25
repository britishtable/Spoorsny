import { describe, expect, it } from 'vitest';
import { DROPPED_KEYS, routePattern, scrubBreadcrumb, scrubEvent, scrubText } from './scrub';

describe('scrubText', () => {
	it('replaces coordinate pairs', () => {
		expect(scrubText('at -33.98563, 18.43013 now')).toBe('at [position] now');
		expect(scrubText('at -33.98563,18.43013 now')).toBe('at [position] now');
		expect(scrubText('LngLat(18.4, -33.9)')).toBe('LngLat([position])');
		expect(scrubText('POINT(18.43013 -33.98563)')).toBe('POINT([position])');
	});

	it('replaces numbers after lat and lon keys', () => {
		expect(scrubText('lat=-33.98&lon=18.43')).toBe('lat=[position]&lon=[position]');
		expect(scrubText('{"latitude":-33.98,"longitude": 18}')).toBe(
			'{"latitude":[position],"longitude": [position]}'
		);
		expect(scrubText('lng: 18.43')).toBe('lng: [position]');
	});

	it('replaces emails, ids, addresses, phone numbers and tokens', () => {
		expect(scrubText('for a.b+c@example.co.za.')).toBe('for [email].');
		expect(scrubText('user 3f2b8c1e-9d4a-4e6b-8a1f-0c2d4e6f8a9b gone')).toBe('user [id] gone');
		expect(scrubText('from 196.25.1.200 or fe80::1ff:fe23:4567:890a')).toBe('from [ip] or [ip]');
		expect(scrubText('from 2001:0db8:85a3:0000:0000:8a2e:0370:7334')).toBe('from [ip]');
		expect(scrubText('call 0821234567')).toBe('call [number]');
		expect(scrubText('Bearer abc.def-ghi token=xyz123')).toBe('Bearer [token] token=[token]');
	});

	it('reduces URLs and paths inside a message', () => {
		expect(scrubText('GET https://api.spoorsny.app/api/v1/hikes/abc123?x=1 failed')).toBe(
			'GET /api/v1/hikes/[id] failed'
		);
		expect(scrubText('no page at /f/Qx7pL2 today')).toBe('no page at /f/[code] today');
	});

	it('removes file content quoted in a message', () => {
		expect(scrubText('bad file <gpx><trk><name>Walk with Sam</name>')).toBe('bad file [text]');
		expect(scrubText(`Unexpected token 'M', "My secret note" is not valid JSON`)).not.toContain('secret');
	});

	it('leaves ordinary numbers and code locations alone', () => {
		for (const s of [
			'app.js:12:345',
			'at https:12',
			'line 42 of 1000, 3 of 5',
			'took 12:34:56',
			'version 1.2.3',
			'Foo::bar and/or 1/2'
		]) {
			expect(scrubText(s)).toBe(s);
		}
		expect(scrubText('at https://spoorsny.app/_app/immutable/chunks/a.js:12:345')).toBe(
			'at /_app/immutable/chunks/a.js:12:345'
		);
	});
});

describe('routePattern', () => {
	it.each([
		['https://spoorsny.app/route/skeleton-gorge?rev=1#x', '/route/[id]'],
		['/hike/abc', '/hike/[id]'],
		['https://spoorsny.app/f#t=secret', '/f'],
		['/f/Qx7pL2', '/f/[code]'],
		['/settings', '/settings'],
		['/privacy', '/privacy'],
		['/reset-password?token=abc', '/reset-password'],
		['/api/v1/forecast?lat=-33.99&lon=18.43', '/api/v1/forecast'],
		['/api/v1/routes/skeleton-gorge/reviews', '/api/v1/routes/[id]/reviews'],
		['/api/v1/tracks/abc/file', '/api/v1/tracks/[id]/file'],
		['/api/v1/friends/requests/abc/accept', '/api/v1/friends/requests/[id]/accept'],
		['/api/v1/friends/invites/redeem', '/api/v1/friends/invites/redeem'],
		['/api/v1/reports/mine', '/api/v1/reports/mine'],
		['/api/v1/blocks/abc', '/api/v1/blocks/[id]'],
		['/api/v1/admin/content-reports/7/hide', '/api/v1/admin/content-reports/[id]/hide'],
		['https://tiles.example/14/9012/9876.png', '/[id]/[id]/[id].png'],
		['/_capacitor_file_/data/Morning%20walk.gpx', '/_capacitor_file_/data/[file]'],
		['blob:https://spoorsny.app/abc', '[url]'],
		['data:text/plain,hello', '[url]']
	])('%s', (url, pattern) => {
		expect(routePattern(url)).toBe(pattern);
	});
});

describe('scrubEvent', () => {
	it('removes the user, dropped keys and positions, and scrubs every message', () => {
		const input = {
			message: 'call 0821234567',
			transaction: '/route/skeleton-gorge',
			server_name: 'phone',
			user: { id: 'u', ip_address: '1.2.3.4' },
			request: {
				url: 'https://spoorsny.app/route/skeleton-gorge?rev=1',
				query_string: 'rev=1',
				headers: { Referer: 'https://spoorsny.app/f/abc', 'User-Agent': 'UA' }
			},
			extra: {
				deep: [{ notes: 'secret', Latitude: -33.9, keep: 'me@example.com' }],
				centre: [18.43013, -33.98563],
				count: 3
			},
			contexts: {
				walk: { track: [1, 2], points: [], lat: 1 },
				trace: { trace_id: '1234567890abcdef1234567890abcdef' }
			},
			tags: { page: '/hike/abc', n: 2 },
			exception: {
				values: [
					{
						value: 'at -33.98563, 18.43013',
						stacktrace: {
							frames: [{ filename: 'https://spoorsny.app/a.js?v=1', lineno: 12, vars: { a: 'b' } }]
						}
					},
					{ value: 'mail me@example.com' }
				]
			},
			breadcrumbs: [
				{ category: 'console', message: 'walk' },
				{ category: 'navigation', data: { from: '/', to: '/route/x' } }
			]
		};
		const before = structuredClone(input);
		const out = scrubEvent(input)!;

		expect(input).toEqual(before);
		expect(out).not.toHaveProperty('user');
		expect(out).not.toHaveProperty('server_name');
		expect(out.message).toBe('call [number]');
		expect(out.transaction).toBe('/route/[id]');
		expect(out.request).toEqual({ url: '/route/[id]', headers: { 'User-Agent': 'UA' } });
		expect(out.extra).toEqual({ deep: [{ keep: '[email]' }], centre: '[position]', count: 3 });
		expect(out.contexts).toEqual({
			walk: {},
			trace: { trace_id: '1234567890abcdef1234567890abcdef' }
		});
		expect(out.tags).toEqual({ page: '/hike/[id]', n: 2 });
		expect(out.exception.values.map((v) => v.value)).toEqual(['at [position]', 'mail [email]']);
		expect(out.exception.values[0].stacktrace!.frames).toEqual([
			{ filename: 'https://spoorsny.app/a.js', lineno: 12 }
		]);
		expect(out.breadcrumbs).toEqual([{ category: 'navigation', data: { from: '/', to: '/route/[id]' } }]);
	});

	it('drops every listed key', () => {
		const extra = Object.fromEntries(DROPPED_KEYS.map((k) => [k, 'x']));
		expect(scrubEvent({ extra })!.extra).toEqual({});
		expect(DROPPED_KEYS).toEqual([
			'gpx', 'notes', 'description', 'text', 'track', 'points', 'lat', 'lon', 'coords', 'email', 'userId'
		]);
	});

	it('copes with a cycle', () => {
		const extra: Record<string, unknown> = {};
		extra.self = extra;
		expect(scrubEvent({ extra })!.extra).toEqual({ self: '[circular]' });
	});

	it('returns null when the event cannot be made safe', () => {
		const extra = {
			get boom(): string {
				throw new Error('no');
			}
		};
		expect(scrubEvent({ extra })).toBeNull();
	});
});

describe('scrubBreadcrumb', () => {
	it.each(['fetch', 'xhr'])('reduces a %s URL', (category) => {
		const out = scrubBreadcrumb({
			category,
			data: { url: '/api/v1/forecast?lat=-33.99&lon=18.43', status_code: 500, body: 'x' }
		});
		expect(out!.data).toEqual({ url: '/api/v1/forecast', status_code: 500 });
	});

	it('takes labels out of a click selector', () => {
		const out = scrubBreadcrumb({
			category: 'ui.click',
			message: 'div > button.x[type="button"][aria-label="Delete Walk with Sam"][title="Sam"]'
		});
		expect(out!.message).toBe('div > button.x[type="button"]');
	});

	it('drops console output', () => {
		expect(scrubBreadcrumb({ category: 'console', message: 'anything' })).toBeNull();
	});
});

describe('scrubbing: review round 1', () => {
	it.each([
		'startLat=-33.98563 startLon=18.43013',
		'userLat: -33.98563',
		'start_lng=18.43013',
		'lat -33.98563 lon 18.43013',
		'latitude -33.98563',
		'-33.98563/18.43013',
		'-33.98563%2C18.43013',
		'GET /tiles/-33.98563/18.43013 failed',
		'33.98563° S, 18.43013° E'
	])('removes the position in %s', (s) => {
		expect(scrubText(s)).not.toMatch(/33\.98|18\.43/);
	});

	it('leaves words that only end like a key, and temperatures', () => {
		for (const s of ['colon: 12', 'flat 3', 'salon=4', 'it was 18.25°C']) {
			expect(scrubText(s)).toBe(s);
		}
	});

	it('removes positions sent as numbers', () => {
		const out = scrubEvent({
			extra: { startLat: -33.98563, userLng: 18, end_lon: 18.4, x: 18.43013, y: -33.98563, n: 2.5, big: 1234.56789 },
			contexts: { walk: { startLatitude: -33.9, salon: 4 } }
		})!;
		expect(out.extra).toEqual({ x: '[position]', y: '[position]', n: 2.5, big: 1234.56789 });
		expect(out.contexts).toEqual({ walk: { salon: 4 } });
	});

	it.each([
		'bad <name>Walk with Sam</name>',
		'bad <trkpt lat="-33.9"><name>Walk with Sam</name>',
		'bad <trkseg>Walk with Sam',
		'bad <metadata>Walk with Sam',
		'bad <desc>Walk with Sam',
		'bad <cmt>Walk with Sam',
		'bad <label>Walk with Sam</label>',
		'Walk with Sam</name></trk>'
	])('removes the markup text in %s', (s) => {
		expect(scrubText(s)).not.toContain('Sam');
	});

	it.each([
		['Error:/f/Qx7pL2', 'Error:/f/[code]'],
		['url:/api/v1/hikes/abc123', 'url:/api/v1/hikes/[id]']
	])('reduces a path after a colon: %s', (s, expected) => {
		expect(scrubText(s)).toBe(expected);
	});

	it.each([
		['x'.repeat(100_000)],
		['a.'.repeat(50_000)],
		['word '.repeat(20_000)],
		['<a>'.repeat(33_000)]
	])('scrubs a very long string quickly (%#)', (s) => {
		const start = performance.now();
		scrubText(s);
		routePattern(`/${s}`);
		// Loose for a busy machine; the quadratic patterns this guards against took seconds.
		expect(performance.now() - start).toBeLessThan(1000);
	});

	it('leaves no half position or email where a long string is cut', () => {
		for (const tail of ['-33.98563, 18.43013', 'someone@example.com']) {
			for (let pad = 3970; pad < 4005; pad++) {
				const out = scrubText(`${'a '.repeat(pad / 2)}${' '.repeat(pad % 2)}${tail} end`);
				expect(out).not.toMatch(/33\.|18\.|some|exam/);
			}
		}
	});

	it('only treats url, from and to as URLs when they look like one', () => {
		const out = scrubEvent({ extra: { from: 'gpx import', to: 'me@example.com', url: 'route/abc' } })!;
		expect(out.extra).toEqual({ from: 'gpx import', to: '[email]', url: '/route/[id]' });
	});
});

describe('scrubbing: review round 2', () => {
	it.each([
		'lat -33.98563, 18.43013',
		'startLat: -33.98563, 18.43013',
		'latitude -33.98563, 18.43013',
		'lat: -33.98563, 18.43013'
	])('removes both numbers in %s', (s) => {
		expect(scrubText(s)).not.toMatch(/33\.98|18\.43/);
	});
});

describe('scrubbing: a latitude with no partner', () => {
	it.each([
		['Invalid LngLat object: (NaN, -33.9)', 'Invalid LngLat object: (NaN, [position])'],
		['at -22.12 now', 'at [position] now'],
		['-29.5', '[position]'],
		['south -34.35719.', 'south [position].']
	])('%s', (s, expected) => {
		expect(scrubText(s)).toBe(expected);
	});

	it('leaves ordinary text and numbers outside the band', () => {
		for (const s of ['v-1.2', 'line -3', 'v-33.9', 'build 2-33.1', 'x_-25.5', 'drift -21.5', 'at -36.0', '33.9 MB']) {
			expect(scrubText(s)).toBe(s);
		}
	});
});

describe('scrubbing: what a purchase is known by', () => {
	it.each([
		['purchase opaquetokenletters.AO-J1OxKq_w-7Zz refused', 'purchase [purchase] refused'],
		['order GPA.3345-1234-5678-90123..4 refunded', 'order [purchase] refunded'],
		['subscription SUB_vsyqdmlzble3uii of CUS_xnxdt6s1zg1f4nx', 'subscription [purchase] of [purchase]'],
		['receipt=abcd&x', 'receipt=[purchase]&x'],
		['{"purchaseToken":"abcd"}', '{"purchaseToken":"[purchase]"}'],
		['DELETE /api/v1/admin/premium/tester-codes/ABCDEFGHJK failed', 'DELETE /api/v1/admin/premium/tester-codes/[code] failed'],
		['opened https://spoorsny.app/t#c=ABCDEFGHJK', 'opened /t']
	])('%s', (s, expected) => {
		expect(scrubText(s)).toBe(expected);
	});

	it('drops the keys they travel under', () => {
		const out = scrubEvent({ extra: { purchaseToken: 'x1', receipt: 'x2', reference: 'x3', orderId: 'x4', testerCode: 'x5', kept: 'yes' } });
		expect(out!.extra).toEqual({ kept: 'yes' });
	});
});
