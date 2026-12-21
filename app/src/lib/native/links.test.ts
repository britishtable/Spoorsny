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

describe('assetlinks.json', () => {
	it('names the package and the one signing key, in the form Android wants', () => {
		const file = JSON.parse(readFileSync(resolve(process.cwd(), 'static/.well-known/assetlinks.json'), 'utf8'));
		const recorded = readFileSync(resolve(process.cwd(), 'android/signing-cert.sha256'), 'utf8').trim();
		const colons = recorded
			.toUpperCase()
			.match(/../g)!
			.join(':');
		expect(file).toHaveLength(1);
		expect(file[0].relation).toEqual(['delegate_permission/common.handle_all_urls']);
		expect(file[0].target.namespace).toBe('android_app');
		expect(file[0].target.package_name).toBe('za.spoorsny.app');
		expect(file[0].target.sha256_cert_fingerprints).toEqual([colons]);
		expect(colons).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
	});
});
