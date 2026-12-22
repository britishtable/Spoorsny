/**
 * What the Android SDK does beyond the options passed from JavaScript. The privacy page depends
 * on both of these.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { scrubEvent } from './scrub';

describe('native crash reporting', () => {
	// @sentry/capacitor doesn't pass enableAutoSessionTracking to Android, which sends sessions
	// unless the manifest says otherwise.
	it('turns sessions off in the manifest', () => {
		// Not new URL(..., import.meta.url): Vite rewrites that into an asset address.
		const path = resolve(
			dirname(fileURLToPath(import.meta.url)),
			'../../../android/app/src/main/AndroidManifest.xml'
		);
		const manifest = readFileSync(path, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
		const application = manifest.slice(
			manifest.indexOf('<application'),
			manifest.indexOf('</application>')
		);
		expect(application).toMatch(
			/<meta-data\s+android:name="io\.sentry\.auto-session-tracking\.enable"\s+android:value="false"\s*\/>/
		);
	});

	// The device context merged into app errors on Android holds the install id outside `user`.
	it('leaves the install id in the device details of an app error', () => {
		const id = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6';
		const out = scrubEvent({ user: { id }, contexts: { device: { id } } })!;
		expect(out).not.toHaveProperty('user');
		expect(out.contexts).toEqual({ device: { id } });
	});
});
