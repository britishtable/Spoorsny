import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathForLink } from './links';

const TOKEN = 'abcDEF123_-abcDEF123_-abcDEF123_-';

describe('pathForLink', () => {
	it('maps the invite link to the app route', () => {
		expect(pathForLink(`https://spoorsny.app/f#t=${TOKEN}`)).toBe(`/f#t=${TOKEN}`);
		expect(pathForLink(`https://spoorsny.app/f/#t=${TOKEN}`)).toBe(`/f#t=${TOKEN}`);
	});

	it('accepts a token of 20 to 100 characters, no fewer or more', () => {
		expect(pathForLink(`https://spoorsny.app/f#t=${'a'.repeat(20)}`)).not.toBeNull();
		expect(pathForLink(`https://spoorsny.app/f#t=${'a'.repeat(100)}`)).not.toBeNull();
		expect(pathForLink(`https://spoorsny.app/f#t=${'a'.repeat(19)}`)).toBeNull();
		expect(pathForLink(`https://spoorsny.app/f#t=${'a'.repeat(101)}`)).toBeNull();
	});

	it.each([
		['another host', `https://evil.example/f#t=${TOKEN}`],
		['a subdomain', `https://www.spoorsny.app/f#t=${TOKEN}`],
		['a lookalike host', `https://spoorsny.app.evil.example/f#t=${TOKEN}`],
		['userinfo', `https://spoorsny.app@evil.example/f#t=${TOKEN}`],
		['userinfo on the real host', `https://user:pw@spoorsny.app/f#t=${TOKEN}`],
		['a port', `https://spoorsny.app:8443/f#t=${TOKEN}`],
		['plain http', `http://spoorsny.app/f#t=${TOKEN}`],
		['another path', `https://spoorsny.app/account#t=${TOKEN}`],
		['a longer path', `https://spoorsny.app/f/x#t=${TOKEN}`],
		['a path that only starts with /f', `https://spoorsny.app/friends#t=${TOKEN}`],
		['a dot-segment path', `https://spoorsny.app/f/../account#t=${TOKEN}`],
		['no fragment', 'https://spoorsny.app/f'],
		['an empty token', 'https://spoorsny.app/f#t='],
		['another fragment', `https://spoorsny.app/f#x=${TOKEN}`],
		['extra fragment content', `https://spoorsny.app/f#t=${TOKEN}&next=//evil.example`],
		['a token with other characters', `https://spoorsny.app/f#t=${'a'.repeat(19)}/`],
		['a query', `https://spoorsny.app/f?next=/account#t=${TOKEN}`],
		['a malformed string', 'not a url'],
		['an empty string', ''],
		['another scheme', `javascript:alert(1)//spoorsny.app/f#t=${TOKEN}`],
		['a custom scheme', `spoorsny://spoorsny.app/f#t=${TOKEN}`]
	])('refuses %s', (_name, url) => {
		expect(pathForLink(url)).toBeNull();
	});
});

describe('pathForLink, the emailed links', () => {
	// 32 random bytes in URL-safe base64, as the server makes them (EmailVerificationService, PasswordResetService).
	const EMAILED = 'q1w2e3r4t5y6u7i8o9p0a1s2d3f4g5h6j7k8l9z0x1c';

	it('maps the verification link to its page, token kept', () => {
		expect(pathForLink(`https://spoorsny.app/verify-email#token=${EMAILED}`)).toBe(`/verify-email#token=${EMAILED}`);
		expect(pathForLink(`https://spoorsny.app/verify-email/#token=${EMAILED}`)).toBe(`/verify-email#token=${EMAILED}`);
	});

	it('maps the password reset link to its page, token kept', () => {
		expect(pathForLink(`https://spoorsny.app/reset-password#token=${EMAILED}`)).toBe(`/reset-password#token=${EMAILED}`);
	});

	it.each([
		['an invite fragment on the verification page', `https://spoorsny.app/verify-email#t=${EMAILED}`],
		['an emailed fragment on the invite page', `https://spoorsny.app/f#token=${EMAILED}`],
		['no token', 'https://spoorsny.app/verify-email'],
		['a short token', `https://spoorsny.app/verify-email#token=${'a'.repeat(19)}`],
		['extra fragment content', `https://spoorsny.app/reset-password#token=${EMAILED}&next=//evil.example`],
		['a query', `https://spoorsny.app/reset-password?next=/account#token=${EMAILED}`],
		['another host', `https://evil.example/verify-email#token=${EMAILED}`],
		['a longer path', `https://spoorsny.app/verify-email/x#token=${EMAILED}`]
	])('refuses %s', (_name, url) => {
		expect(pathForLink(url)).toBeNull();
	});
});

describe('the manifest', () => {
	it('claims each address the app will act on, and no other', () => {
		const manifest = readFileSync(resolve(process.cwd(), 'android/app/src/main/AndroidManifest.xml'), 'utf8');
		const filter = manifest.slice(manifest.indexOf('android:autoVerify="true"'));
		const claimed = [...filter.slice(0, filter.indexOf('</intent-filter>')).matchAll(/android:path="([^"]+)"/g)].map((m) => m[1]);
		expect(claimed.sort()).toEqual(['/f', '/reset-password', '/verify-email']);
	});
});

describe('assetlinks.json', () => {
	it('names the package and both keys a build can be signed with, in the form Android wants', () => {
		const file = JSON.parse(readFileSync(resolve(process.cwd(), 'static/.well-known/assetlinks.json'), 'utf8'));
		// Our own key signs builds installed from this computer, and is the upload key for Google Play.
		// Google Play signs what it hands out with a key it made and keeps.
		const colons = ['android/signing-cert.sha256', 'android/play-signing-cert.sha256'].map((path) =>
			readFileSync(resolve(process.cwd(), path), 'utf8')
				.trim()
				.toUpperCase()
				.match(/../g)!
				.join(':')
		);
		expect(file).toHaveLength(1);
		expect(file[0].relation).toEqual(['delegate_permission/common.handle_all_urls']);
		expect(file[0].target.namespace).toBe('android_app');
		expect(file[0].target.package_name).toBe('za.spoorsny.app');
		expect(file[0].target.sha256_cert_fingerprints).toEqual(colons);
		for (const one of colons) expect(one).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
		expect(new Set(colons).size).toBe(2);
	});
});
