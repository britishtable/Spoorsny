// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

const flag = vi.hoisted(() => ({ NATIVE: false }));
vi.mock('$lib/native/flag', () => flag);

import { countVisits } from './visits';

const beacons = () => document.querySelectorAll('script[data-cf-beacon]');
const at = (hostname: string) => vi.stubGlobal('location', { hostname });

afterEach(() => {
	beacons().forEach((s) => s.remove());
	flag.NATIVE = false;
	vi.unstubAllGlobals();
});

describe('countVisits', () => {
	it('counts a visit to the website, once', () => {
		at('spoorsny.app');
		countVisits();
		countVisits();
		expect(beacons()).toHaveLength(1);
		const s = beacons()[0] as HTMLScriptElement;
		expect(s.src).toBe('https://static.cloudflareinsights.com/beacon.min.js');
		expect(JSON.parse(s.dataset.cfBeacon ?? '{}').token).toMatch(/^[0-9a-f]{32}$/);
	});

	it('counts nothing anywhere else: a test, a preview, a local server', () => {
		at('localhost');
		countVisits();
		expect(beacons()).toHaveLength(0);
	});

	it('counts nothing in the Android app', () => {
		flag.NATIVE = true;
		at('spoorsny.app');
		countVisits();
		expect(beacons()).toHaveLength(0);
	});
});
