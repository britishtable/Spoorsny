import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { get } from 'svelte/store';

// Sentry is mocked: the tests count imports, and see the options init gets.
const sentry = vi.hoisted(() => ({
	imported: 0,
	init: vi.fn(),
	close: vi.fn(async () => {}),
	svelteInit: vi.fn(),
	svelteClose: vi.fn(async () => {}),
	capture: vi.fn(),
	svelteCapture: vi.fn()
}));
vi.mock('@sentry/capacitor', () => {
	sentry.imported++;
	return { init: sentry.init, close: sentry.close, captureException: sentry.capture };
});
vi.mock('@sentry/svelte', () => ({ init: sentry.svelteInit, close: sentry.svelteClose, captureException: sentry.svelteCapture }));
const native = vi.hoisted(() => ({ on: false }));
vi.mock('$lib/native/flag', () => ({ get NATIVE() { return native.on; } }));
vi.mock('@capacitor/app', () => ({
	App: { getInfo: async () => ({ id: 'za.spoorsny.app', name: 'Spoorsny', version: '0.1.42', build: '42' }) }
}));

const DSN = 'https://abc@o1.ingest.de.sentry.io/1';

/** The page's address, as the browser gives it. */
function at(origin: string): void {
	vi.stubGlobal('location', { origin });
}

async function load() {
	return import('./report');
}

beforeEach(() => {
	vi.resetModules();
	localStorage.clear();
	at('https://spoorsny.app');
	native.on = false;
	sentry.imported = 0;
	sentry.init.mockReset();
	sentry.close.mockReset().mockResolvedValue(undefined);
	sentry.capture.mockReset();
	sentry.svelteCapture.mockReset();
	sentry.svelteInit.mockReset();
	sentry.svelteClose.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

describe('the switch', () => {
	it('is on by default', async () => {
		const { errorReports } = await load();
		expect(get(errorReports)).toBe(true);
	});

	it('is remembered off', async () => {
		const first = await load();
		first.errorReports.set(false);
		expect(localStorage.getItem('ks-error-reports')).toBe('0');
		vi.resetModules();
		const again = await load();
		expect(get(again.errorReports)).toBe(false);
	});
});

describe('sentryOptions', () => {
	it('sends no personal data, no tracing, and every error', async () => {
		const { sentryOptions } = await load();
		const o = sentryOptions(DSN, 'spoorsny-web');
		expect(o).toMatchObject({ dsn: DSN, release: 'spoorsny-web', sendDefaultPii: false, tracesSampleRate: 0, sampleRate: 1 });
		expect(o).not.toHaveProperty('replaysSessionSampleRate');
		expect(o).not.toHaveProperty('integrations');
		expect(typeof o.environment).toBe('string');
	});

	it('beforeSend returns the scrubbed event', async () => {
		const { sentryOptions } = await load();
		const beforeSend = sentryOptions(DSN, 'r').beforeSend as (e: unknown) => Record<string, unknown> | null;
		const out = beforeSend({
			message: 'at -33.98563, 18.43013 now',
			user: { id: 'u1', email: 'thandi@example.com' },
			extra: { gpx: '<gpx><name>Thandi</name></gpx>' }
		});
		expect(out).toEqual({ message: 'at [position] now', extra: {} });
	});

	it("beforeSend drops the phone's name and keeps its model", async () => {
		const { sentryOptions } = await load();
		const beforeSend = sentryOptions(DSN, 'r').beforeSend as (e: unknown) => Record<string, unknown> | null;
		const out = beforeSend({ contexts: { device: { name: "Sam's phone", model: 'Pixel 7', family: 'Pixel' }, os: { name: 'Android' } } });
		expect(out?.contexts).toEqual({ device: { model: 'Pixel 7', family: 'Pixel' }, os: { name: 'Android' } });
	});

	it('beforeBreadcrumb scrubs a fetch to its route pattern', async () => {
		const { sentryOptions } = await load();
		const beforeBreadcrumb = sentryOptions(DSN, 'r').beforeBreadcrumb as (b: unknown) => unknown;
		expect(beforeBreadcrumb({ category: 'fetch', data: { method: 'GET', url: '/api/v1/forecast?lat=-33.99&lon=18.43' } }))
			.toEqual({ category: 'fetch', data: { method: 'GET', url: '/api/v1/forecast' } });
	});
});

describe('initErrorReports', () => {
	it('without a DSN, never imports Sentry', async () => {
		vi.stubEnv('PUBLIC_SENTRY_DSN', '');
		const { initErrorReports } = await load();
		await initErrorReports();
		expect(sentry.imported).toBe(0);
		expect(sentry.init).not.toHaveBeenCalled();
	});

	it.each([
		'https://abc@o1.ingest.us.sentry.io/1',
		'https://abc@o1.ingest.sentry.io/1',
		'https://abc@o1.ingest.de.sentry.io.example.invalid/1',
		'https://abc@example.invalid/1?.ingest.de.sentry.io',
		'o1.ingest.de.sentry.io/1',
		'not a dsn'
	])('with a DSN outside the EU region or malformed, never imports Sentry: %s', async (dsn) => {
		vi.stubEnv('PUBLIC_SENTRY_DSN', dsn);
		const { initErrorReports } = await load();
		await initErrorReports();
		expect(sentry.imported).toBe(0);
		expect(sentry.init).not.toHaveBeenCalled();
	});

	it.each([
		'http://localhost:4173',
		'http://127.0.0.1:4173',
		'http://spoorsny.app',
		'https://preview.spoorsny.app',
		'https://spoorsny.app.example.invalid'
	])('a build of the website served anywhere but the real site never imports Sentry: %s', async (origin) => {
		vi.stubEnv('PUBLIC_SENTRY_DSN', DSN);
		at(origin);
		const { initErrorReports } = await load();
		await initErrorReports();
		expect(sentry.imported).toBe(0);
		expect(sentry.svelteInit).not.toHaveBeenCalled();
	});

	it('on the web, starts only the Svelte SDK, once, with the scrubbing options', async () => {
		vi.stubEnv('PUBLIC_SENTRY_DSN', DSN);
		const { initErrorReports } = await load();
		await initErrorReports();
		await initErrorReports();
		expect(sentry.imported).toBe(0);
		expect(sentry.svelteInit).toHaveBeenCalledOnce();
		const [options] = sentry.svelteInit.mock.calls[0];
		expect(options).toMatchObject({ dsn: DSN, sendDefaultPii: false, tracesSampleRate: 0, release: 'spoorsny-web' });
		expect(options.beforeSend({ message: 'me@example.com' })).toEqual({ message: '[email]' });
	});

	it('on the phone, starts the Capacitor SDK with the Svelte one, named as the native side does', async () => {
		vi.stubEnv('PUBLIC_SENTRY_DSN', DSN);
		native.on = true;
		// Where Capacitor serves the app's pages from.
		at('https://localhost');
		const { initErrorReports } = await load();
		await initErrorReports();
		expect(sentry.init).toHaveBeenCalledOnce();
		const [options, siblingInit] = sentry.init.mock.calls[0];
		expect(siblingInit).toBe(sentry.svelteInit);
		expect(options).toMatchObject({ dsn: DSN, sendDefaultPii: false, release: 'za.spoorsny.app@0.1.42+42' });
		expect(sentry.svelteInit).not.toHaveBeenCalled();
	});

	it('with the switch off before start, never starts Sentry', async () => {
		vi.stubEnv('PUBLIC_SENTRY_DSN', DSN);
		const { initErrorReports, errorReports } = await load();
		errorReports.set(false);
		await initErrorReports();
		expect(sentry.svelteInit).not.toHaveBeenCalled();
		expect(sentry.imported).toBe(0);
	});

	it.each([
		['web', false, sentry.svelteInit, sentry.svelteClose],
		['phone', true, sentry.init, sentry.close]
	])('switched off after start, closes Sentry at once; on again, starts it again: %s', async (_name, on, init, close) => {
		vi.stubEnv('PUBLIC_SENTRY_DSN', DSN);
		native.on = on;
		const { initErrorReports, errorReports } = await load();
		await initErrorReports();
		expect(init).toHaveBeenCalledOnce();
		errorReports.set(false);
		await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
		errorReports.set(true);
		await vi.waitFor(() => expect(init).toHaveBeenCalledTimes(2));
	});

	it('a Sentry that fails to load does not break the app', async () => {
		vi.stubEnv('PUBLIC_SENTRY_DSN', DSN);
		sentry.svelteInit.mockImplementation(() => { throw new Error('no'); });
		const { initErrorReports } = await load();
		await expect(initErrorReports()).resolves.toBeUndefined();
	});
});

describe('reportError', () => {
	const error = new Error('Not moved.');

	it.each([
		['web', false, sentry.svelteCapture],
		['phone', true, sentry.capture]
	])('sends an error the app caught, by the SDK that runs: %s', async (_name, on, capture) => {
		vi.stubEnv('PUBLIC_SENTRY_DSN', DSN);
		native.on = on;
		const { initErrorReports, reportError } = await load();
		await initErrorReports();
		reportError(error);
		expect(capture.mock.calls).toEqual([[error]]);
	});

	it('one from before Sentry has started is sent once it has', async () => {
		vi.stubEnv('PUBLIC_SENTRY_DSN', DSN);
		const { initErrorReports, reportError } = await load();
		reportError(error);
		await initErrorReports();
		expect(sentry.svelteCapture.mock.calls).toEqual([[error]]);
	});

	it('with the switch off nothing is sent, nor kept for when it is on', async () => {
		vi.stubEnv('PUBLIC_SENTRY_DSN', DSN);
		const { initErrorReports, errorReports, reportError } = await load();
		reportError(error);
		errorReports.set(false);
		reportError(error);
		await initErrorReports();
		errorReports.set(true);
		await vi.waitFor(() => expect(sentry.svelteInit).toHaveBeenCalledOnce());
		await new Promise((r) => setTimeout(r));
		expect(sentry.svelteCapture).not.toHaveBeenCalled();
	});

	it('never throws', async () => {
		vi.stubEnv('PUBLIC_SENTRY_DSN', DSN);
		sentry.svelteCapture.mockImplementation(() => { throw new Error('no'); });
		const { initErrorReports, reportError } = await load();
		await initErrorReports();
		expect(() => reportError(error)).not.toThrow();
	});
});
