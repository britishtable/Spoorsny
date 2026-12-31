import { get, writable } from 'svelte/store';
import { NATIVE } from '$lib/native/flag';
import { SITE } from '$lib/seo/seo';
import { scrubBreadcrumb, scrubEvent } from './scrub';

/**
 * Crash and error reports, to Sentry: from the website, the app's web view and, on the phone, the
 * app's native side. Everything is scrubbed before it leaves (scrub.ts). Only the real site and the
 * app report: .env.production gives every production build the address, so the same build served from
 * anywhere else (a preview, the browser tests, CI) never loads Sentry. Nor does a build without
 * PUBLIC_SENTRY_DSN (development, forks), or with one outside Sentry's EU region.
 */

const KEY = 'ks-error-reports';

export function readStoredErrorReports(stored: string | null): boolean {
	return stored !== '0';
}

function initial(): boolean {
	try {
		return readStoredErrorReports(globalThis.localStorage?.getItem(KEY) ?? null);
	} catch {
		return true;
	}
}

/** The switch in Settings: on unless the person turned it off. */
export const errorReports = writable<boolean>(initial());
errorReports.subscribe((on) => {
	try {
		globalThis.localStorage?.setItem(KEY, on ? '1' : '0');
	} catch {
		/* not remembered */
	}
});

/**
 * Every error is sent. Sentry's free Developer plan takes 5,000 errors a month and keeps them
 * 30 days (sentry.io/pricing, read 2026-12-22); at launch the app sends far fewer than that.
 */
export const SAMPLE_RATE = 1.0;

type Event = Parameters<typeof scrubEvent>[0];

/** The phone's name is often its owner's ("Sam's phone"); its model is all a report needs. */
function withoutDeviceName(e: Event): Event {
	const device = e.contexts?.device;
	if (!device || typeof device !== 'object' || !('name' in device)) return e;
	const { name: _name, ...rest } = device as Record<string, unknown>;
	return { ...e, contexts: { ...e.contexts, device: rest } };
}

export function sentryOptions(dsn: string, release: string): Record<string, unknown> {
	return {
		dsn,
		release,
		environment: import.meta.env.PROD ? 'production' : 'development',
		// No IP, no cookies, no user: the account is never named in a report.
		sendDefaultPii: false,
		// Errors only: no performance tracing (spans are not scrubbed), and no replay or feedback,
		// which are not among the default integrations.
		tracesSampleRate: 0,
		sampleRate: SAMPLE_RATE,
		// Sessions would report each start of the app, not something that went wrong.
		enableAutoSessionTracking: false,
		beforeSend: (event: Event) => scrubEvent(withoutDeviceName(event)),
		beforeBreadcrumb: (breadcrumb: Parameters<typeof scrubBreadcrumb>[0]) => scrubBreadcrumb(breadcrumb)
	};
}

// The privacy page says reports are stored in the European Union, so only Sentry's EU region is used.
const EU_HOST = '.ingest.de.sentry.io';

/** The DSN, or null (reporting off) when it is unset, malformed or not an EU project's. */
function sentryDsn(): string | null {
	const dsn: unknown = import.meta.env.PUBLIC_SENTRY_DSN;
	if (typeof dsn !== 'string') return null;
	try {
		return new URL(dsn.trim()).hostname.endsWith(EU_HOST) ? dsn.trim() : null;
	} catch {
		return null;
	}
}

/** The app, or the website at its own address. */
function isReal(): boolean {
	return NATIVE || globalThis.location?.origin === SITE;
}

/**
 * On the phone, the same name the native side gives its crashes, so both land in one release.
 * The source maps are uploaded under these names (scripts/sentry-upload.mjs, whose test reads this).
 */
async function release(): Promise<string> {
	if (!NATIVE) return 'spoorsny-web';
	const { App } = await import('@capacitor/app');
	const info = await App.getInfo();
	return `${info.id}@${info.version}+${info.build}`;
}

// Of the running SDK, all that is used here.
let sentry: { close: () => PromiseLike<unknown>; captureException: (error: unknown) => unknown } | null = null;
let started = false;
/** Errors from before Sentry had started, to be sent once it has. The first few say enough. */
let early: unknown[] = [];
const EARLY_MAX = 5;

/** Reports an error the app caught and carried on from; one it did not catch, Sentry finds by itself. Never throws. */
export function reportError(error: unknown): void {
	if (!get(errorReports)) return;
	if (!sentry) {
		if (early.length < EARLY_MAX) early.push(error);
		return;
	}
	try {
		sentry.captureException(error);
	} catch {
		/* reporting must not break the app */
	}
}

async function start(dsn: string): Promise<void> {
	if (sentry) return;
	const options = sentryOptions(dsn, await release());
	// Only the phone loads @sentry/capacitor, which would put Capacitor into the website.
	if (NATIVE) {
		const [capacitor, svelte] = await Promise.all([import('@sentry/capacitor'), import('@sentry/svelte')]);
		capacitor.init(options as Parameters<typeof capacitor.init>[0], svelte.init);
		sentry = capacitor;
	} else {
		const svelte = await import('@sentry/svelte');
		svelte.init(options);
		sentry = svelte;
	}
	for (const error of early.splice(0)) reportError(error);
}

async function stop(): Promise<void> {
	early = [];
	const running = sentry;
	if (!running) return;
	sentry = null;
	// Stops sending now; on the phone it also closes the native side, which then stays off,
	// since start() is not called at the next start of the app.
	await running.close();
}

/**
 * Starts Sentry on the real site or the app when there is a DSN and the switch is on, and follows the switch from then on.
 * Called once, from the layout. Never throws: reporting must not break the app.
 */
export async function initErrorReports(): Promise<void> {
	if (started) return;
	started = true;
	const dsn = isReal() ? sentryDsn() : null;
	if (!dsn) return;
	let queue = Promise.resolve();
	errorReports.subscribe((on) => {
		queue = queue.then(() => (on ? start(dsn) : stop())).catch(() => {});
	});
	await queue;
}
