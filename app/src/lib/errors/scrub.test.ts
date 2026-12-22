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
