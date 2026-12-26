import { describe, expect, it } from 'vitest';
import { BUYING, openStore, publicKey, STORE_KEY } from './store';

describe('whether this build can sell', () => {
	it('is off here, as on the website: no Android build, no key', async () => {
		expect(BUYING).toBe(false);
		expect(STORE_KEY).toBe(null);
		await expect(openStore()).rejects.toThrow('No store here');
	});

	it("takes RevenueCat's public Google key in the Android build, and nothing else", () => {
		expect(publicKey(true, ' goog_abc ')).toBe('goog_abc');
		expect(publicKey(false, 'goog_abc')).toBe(null);
		for (const no of [undefined, '', 'sk_abc', 'appl_abc', 'test_abc', true]) expect(publicKey(true, no)).toBe(null);
	});
});
