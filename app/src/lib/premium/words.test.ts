import { describe, expect, it } from 'vitest';
import type { PremiumAnswer } from './entitlement';
import { concerns, day, EXTRAS, noticeFor, photosFull, spaceFull, standing, terms } from './words';

const NOW = Date.parse('2027-03-07T08:00:00Z');
const a = (over: Partial<PremiumAnswer>): PremiumAnswer => ({
	premium: true, until: '2027-03-14T08:00:00Z', periodEnd: '2027-03-14T08:00:00Z', state: 'ACTIVE', plan: 'YEARLY', source: 'PLAY',
	willRenew: true, trial: false, graceEndsAt: null, canBuy: false, playAvailable: true, testerPrice: false, foundingTester: false,
	trialAvailable: false, freeRegionGroup: null, freeRegionChangeFrom: null, limits: { photosPerHike: 100, photoBytes: 1 },
	asOf: '2027-03-07T08:00:00Z', ...over
});

describe('the terms', () => {
	const yearly = { id: 'yearly', price: 'R 399,00', perMonth: 'R 33,25', trialDays: 7 } as const;
	it('say the free days, the price, the renewal, the cancelling and the reminder', () => {
		expect(terms(yearly, true)).toBe("7 days free, then R 399,00 a year until you cancel. Renews each year. Cancel any time in Google Play. We'll remind you two days before the first charge.");
	});
	it('say nothing of a free week to someone who gets none', () => {
		expect(terms(yearly, false)).toBe('R 399,00 a year until you cancel. Renews each year. Cancel any time in Google Play.');
		expect(terms({ id: 'monthly', price: 'R 49,00', perMonth: null, trialDays: null }, true)).toBe('R 49,00 a month until you cancel. Renews each month. Cancel any time in Google Play.');
	});
});

describe('what Premium gives', () => {
	it('is all built', () => {
		expect(EXTRAS.filter((e) => e.ready).map((e) => e.text)).toEqual([
			'Every offline region, with its updates', '100 photos on a hike, and 5 GB for them all', 'A supporter badge beside your name'
		]);
	});
	it('the photo limits, in the spec\'s words', () => {
		expect(photosFull(20, 100)).toBe('20 photos on this hike. Premium allows 100.');
		expect(photosFull(20, 100, true)).toBe('20 photos on this place. Premium allows 100.');
		expect(spaceFull(500_000_000, 5_000_000_000)).toBe('Your photos fill the 500 MB an account can keep. Premium allows 5 GB.');
	});
});

describe('how a subscription stands', () => {
	const says = (over: Partial<PremiumAnswer>) => standing(a(over), NOW)?.says;
	it('has words for every state', () => {
		expect(says({ state: 'TRIAL', trial: true })).toBe('Your free week ends on 14 March. Google Play charges you then, unless you cancel before.');
		expect(says({})).toBe('Renews on 14 March.');
		expect(says({ state: 'CANCELLED', willRenew: false })).toBe("You've cancelled. Premium stays on until 14 March.");
		expect(says({ state: 'CANCELLED', willRenew: false, trial: true })).toBe("You've cancelled. Premium stays on until 14 March, and you won't be charged.");
		expect(says({ state: 'GRACE', periodEnd: '2027-03-06T08:00:00Z', graceEndsAt: '2027-03-09T08:00:00Z' })).toBe("Google Play couldn't take your payment. Premium stays on until 9 March. Fix the payment in Google Play to keep it.");
		expect(says({ state: 'ON_HOLD', premium: false, until: null })).toBe("Google Play couldn't take your payment, so Premium is off. Fix the payment in Google Play and it comes back by itself.");
		expect(standing(a({ state: null }), NOW)).toBe(null);
		expect(standing(a({ state: 'EXPIRED' }), NOW)).toBe(null);
		expect(standing(a({ state: 'REVOKED' }), NOW)).toBe(null);
	});
	it('a renewal Google has not reported yet', () => {
		expect(says({ premium: false, until: null, periodEnd: '2027-03-07T07:00:00Z' })).toBe('Your subscription is being renewed. This can take a few hours.');
	});
	it("gives the subscription's date, not the end of a tester's free Premium", () => {
		expect(says({ state: 'TRIAL', until: '2027-05-01T08:00:00Z' })).toContain('14 March');
	});
	it('names the plan', () => {
		expect(standing(a({ plan: 'YEARLY_TESTER' }), NOW)?.plan).toBe('Yearly plan, closed tester price');
		expect(standing(a({ plan: 'MONTHLY' }), NOW)?.plan).toBe('Monthly plan');
	});
	it('never sends a card subscriber to Google Play', () => {
		for (const state of ['TRIAL', 'ACTIVE', 'CANCELLED', 'GRACE'] as const) {
			expect(says({ state, source: 'WEB', graceEndsAt: '2027-03-09T08:00:00Z' })).not.toContain('Google');
		}
	});
	it('dates are South African, with the year when it is far off', () => {
		expect(day('2027-03-14T22:30:00Z', NOW)).toBe('15 March');
		expect(day('2028-03-06T08:00:00Z', NOW)).toBe('6 March 2028');
	});
});

describe('the one notice', () => {
	it('comes two days before a free week is charged, and not otherwise', () => {
		const trial = a({ state: 'TRIAL', trial: true });
		const end = Date.parse('2027-03-14T08:00:00Z');
		expect(noticeFor(trial, end - 48 * 3600_000 - 1)).toBe(null);
		expect(noticeFor(trial, end - 48 * 3600_000)?.text).toBe('Your free week of Premium ends on 14 March. Google Play charges you then, unless you cancel before.');
		expect(noticeFor(trial, end)).toBe(null);
		expect(noticeFor(a({ state: 'CANCELLED', trial: true, willRenew: false }), end - 3600_000)).toBe(null);
	});
	it('comes when a payment fails, once for grace and hold together', () => {
		expect(noticeFor(a({ state: 'GRACE' }), NOW)?.key).toBe('payment');
		expect(noticeFor(a({ state: 'ON_HOLD' }), NOW)?.key).toBe('payment');
		expect(noticeFor(a({}), NOW)).toBe(null);
		expect(noticeFor(null, NOW)).toBe(null);
	});
});

it('Premium is mentioned only to those it concerns', () => {
	expect(concerns(null)).toBe(false);
	const free = { premium: false, state: null, until: null, periodEnd: null } as const;
	expect(concerns(a({ ...free, canBuy: true, playAvailable: false }))).toBe(false);
	expect(concerns(a({ ...free, canBuy: false }))).toBe(false);
	expect(concerns(a({ ...free, canBuy: true }))).toBe(true);
	expect(concerns(a({ premium: false, state: 'ON_HOLD' }))).toBe(true);
	// An answer kept from before the server had the field.
	expect(concerns(a({ ...free, canBuy: true, playAvailable: undefined as unknown as boolean }))).toBe(false);
});
