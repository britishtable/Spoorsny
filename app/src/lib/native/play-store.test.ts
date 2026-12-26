import { beforeEach, describe, expect, it, vi } from 'vitest';

const plugin = vi.hoisted(() => ({
	isConfigured: vi.fn(), configure: vi.fn(), logIn: vi.fn(), logOut: vi.fn(), getOfferings: vi.fn(),
	purchaseSubscriptionOption: vi.fn(), restorePurchases: vi.fn()
}));
vi.mock('@revenuecat/purchases-capacitor', () => ({
	Purchases: plugin,
	DEVICE_IDENTIFIER_COLLECTION_MODE: { MANUAL_ONLY: 'MANUAL_ONLY' },
	STORE_REPLACEMENT_MODE: { WITHOUT_PRORATION: 'WITHOUT_PRORATION' }
}));
import { playStore } from './play-store';

const phase = (formatted: string) => ({ price: { formatted }, billingPeriod: { unit: 'YEAR', value: 1 } });
function product(plan: string, price: string, free: { unit: string; value: number } | null) {
	const base = { id: plan, isBasePlan: true, freePhase: null, fullPricePhase: phase(price) };
	const offer = { id: `${plan}:free-week`, isBasePlan: false, freePhase: { billingPeriod: free }, fullPricePhase: phase(price) };
	return {
		product: {
			identifier: `premium:${plan}`, priceString: 'Free', pricePerMonthString: 'R 33,25',
			subscriptionOptions: free ? [offer, base] : [base]
		}
	};
}
const offer = (...availablePackages: unknown[]) => plugin.getOfferings.mockResolvedValue({ current: { availablePackages } });

beforeEach(() => {
	for (const f of Object.values(plugin)) f.mockReset().mockResolvedValue(undefined);
	plugin.isConfigured.mockResolvedValue({ isConfigured: false });
	offer(product('monthly', 'R 49,00', { unit: 'DAY', value: 7 }), product('yearly', 'R 399,00', { unit: 'WEEK', value: 1 }),
		product('yearly-tester', 'R 299,00', null), product('weekly', 'R 9,00', null), { product: { identifier: 'other:yearly' } });
});

describe('whose purchases they are', () => {
	it("gives RevenueCat the account's id, and nothing it can do without", async () => {
		const store = playStore('goog_k');
		await store.connect('u1');
		await store.connect('u1');
		expect(plugin.configure).toHaveBeenCalledOnce();
		expect(plugin.configure).toHaveBeenCalledWith({
			apiKey: 'goog_k', appUserID: 'u1', deviceIdentifierCollectionMode: 'MANUAL_ONLY', shouldShowInAppMessagesAutomatically: false
		});
	});

	it('moves to the next person who signs in, without an anonymous one between', async () => {
		const store = playStore('goog_k');
		const first = store.connect('u1');
		plugin.isConfigured.mockResolvedValueOnce({ isConfigured: false }).mockResolvedValue({ isConfigured: true });
		await Promise.all([first, store.connect('u2')]);
		expect(plugin.configure).toHaveBeenCalledOnce();
		expect(plugin.logIn).toHaveBeenCalledOnce();
		expect(plugin.logIn).toHaveBeenCalledWith({ appUserID: 'u2' });
		expect(plugin.logOut).not.toHaveBeenCalled();
	});

	it('lets go of an account that is deleted, so that nothing asks about it again', async () => {
		const store = playStore('goog_k');
		await store.leave();
		expect(plugin.logOut).not.toHaveBeenCalled(); // never connected
		await store.connect('u1');
		plugin.logOut.mockRejectedValueOnce(new Error('no signal'));
		await store.leave();
		expect(plugin.logOut).toHaveBeenCalledOnce();
		plugin.isConfigured.mockResolvedValue({ isConfigured: true });
		await store.connect('u2');
		expect(plugin.logIn).toHaveBeenCalledWith({ appUserID: 'u2' });
	});

	it('a connection that failed is tried again', async () => {
		const store = playStore('goog_k');
		plugin.configure.mockRejectedValueOnce(new Error('no'));
		await expect(store.connect('u1')).rejects.toThrow('no');
		await store.connect('u1');
		expect(plugin.configure).toHaveBeenCalledTimes(2);
	});
});

describe('what is for sale', () => {
	it("is Google's plans, prices and free days, and only ours", async () => {
		expect(await playStore('goog_k').plans()).toEqual([
			{ id: 'monthly', price: 'R 49,00', perMonth: null, trialDays: 7 },
			{ id: 'yearly', price: 'R 399,00', perMonth: 'R 33,25', trialDays: 7 },
			{ id: 'yearly-tester', price: 'R 299,00', perMonth: 'R 33,25', trialDays: null }
		]);
	});

	it('is nothing without an offering', async () => {
		plugin.getOfferings.mockResolvedValue({ current: null });
		expect(await playStore('goog_k').plans()).toEqual([]);
	});
});

describe('buying', () => {
	const bought = () => plugin.purchaseSubscriptionOption.mock.calls[0][0];

	it('takes the free week, or the plan without it', async () => {
		const store = playStore('goog_k');
		await store.plans();
		expect(await store.buy('yearly', { trial: true })).toBe('done');
		expect(bought().subscriptionOption.id).toBe('yearly:free-week');
		expect(bought().storeProductChangeInfo).toBeUndefined();
		plugin.purchaseSubscriptionOption.mockClear();
		await store.buy('yearly', { trial: false });
		expect(bought().subscriptionOption.id).toBe('yearly');
	});

	it('takes the plan itself when Google offers no free week', async () => {
		const store = playStore('goog_k');
		await store.plans();
		await store.buy('yearly-tester', { trial: true });
		expect(bought().subscriptionOption.id).toBe('yearly-tester');
	});

	it('moves from monthly to yearly, charged when the month ends', async () => {
		const store = playStore('goog_k');
		await store.plans();
		await store.buy('yearly', { trial: false, from: 'monthly' });
		expect(bought().storeProductChangeInfo).toEqual({ oldProductIdentifier: 'premium:monthly', replacementMode: 'WITHOUT_PRORATION' });
	});

	it("says what became of it, by RevenueCat's error numbers", async () => {
		const store = playStore('goog_k');
		await store.plans();
		const cases = { '1': 'cancelled', '2': 'failed', '7': 'elsewhere', '10': 'offline', '13': 'elsewhere', '20': 'pending', '35': 'offline', '40': 'elsewhere', '23': 'failed' };
		for (const [code, result] of Object.entries(cases)) {
			plugin.purchaseSubscriptionOption.mockRejectedValueOnce({ code });
			expect(await store.buy('yearly', { trial: false }), code).toBe(result);
		}
		plugin.purchaseSubscriptionOption.mockRejectedValueOnce(null);
		expect(await store.buy('yearly', { trial: false })).toBe('failed');
	});

	it('one already bought is looked up instead', async () => {
		const store = playStore('goog_k');
		await store.plans();
		plugin.purchaseSubscriptionOption.mockRejectedValue({ code: '6' });
		expect(await store.buy('yearly', { trial: false })).toBe('done');
		plugin.restorePurchases.mockRejectedValue({ code: '7' });
		expect(await store.buy('yearly', { trial: false })).toBe('elsewhere');
	});

	it('never buys a plan Google has not listed', async () => {
		expect(await playStore('goog_k').buy('yearly', { trial: false })).toBe('failed');
		expect(plugin.purchaseSubscriptionOption).not.toHaveBeenCalled();
	});
});
