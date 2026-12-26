import {
	DEVICE_IDENTIFIER_COLLECTION_MODE, Purchases, STORE_REPLACEMENT_MODE,
	type PurchasesStoreProduct, type SubscriptionOption
} from '@revenuecat/purchases-capacitor';
import type { PlanId, Store, StorePlan, StoreResult } from '$lib/premium/store';

/**
 * Google Play's subscriptions through RevenueCat's plugin. The only file that imports it, so that the
 * website's build never does. What RevenueCat thinks the hiker is entitled to is never read: the
 * server decides that.
 */

const SUBSCRIPTION = 'premium';
const PLANS: readonly PlanId[] = ['yearly', 'monthly', 'yearly-tester'];

/** `premium:yearly` is the plan `yearly`; anything else is not ours. */
function planOf(product: PurchasesStoreProduct): PlanId | null {
	return PLANS.find((p) => product.identifier === `${SUBSCRIPTION}:${p}`) ?? null;
}

const basePlan = (p: PurchasesStoreProduct): SubscriptionOption | null =>
	p.subscriptionOptions?.find((o) => o.isBasePlan) ?? null;
/** Google lists an offer only for someone who may take it. */
const freeOffer = (p: PurchasesStoreProduct): SubscriptionOption | null =>
	p.subscriptionOptions?.find((o) => !o.isBasePlan && o.freePhase !== null) ?? null;

function freeDays(offer: SubscriptionOption | null): number | null {
	const period = offer?.freePhase?.billingPeriod;
	if (!period) return null;
	if (period.unit === 'DAY') return period.value;
	return period.unit === 'WEEK' ? period.value * 7 : null;
}

/** RevenueCat's error numbers (PURCHASES_ERROR_CODE). */
const CANCELLED = '1';
const ALREADY_PURCHASED = '6';
const PENDING = '20';
const ANOTHERS = ['7', '13', '40'];
const NO_SIGNAL = ['10', '35'];

function resultOf(error: unknown): StoreResult {
	const code = String((error as { code?: unknown } | null)?.code ?? '');
	if (code === CANCELLED) return 'cancelled';
	if (code === PENDING) return 'pending';
	if (ANOTHERS.includes(code)) return 'elsewhere';
	if (NO_SIGNAL.includes(code)) return 'offline';
	return 'failed';
}

export function playStore(apiKey: string): Store {
	let who: string | null = null;
	let connecting: Promise<void> = Promise.resolve();
	const products = new Map<PlanId, PurchasesStoreProduct>();

	async function connectNow(userId: string): Promise<void> {
		if (who === userId) return;
		const { isConfigured } = await Purchases.isConfigured();
		if (isConfigured) {
			// Not logOut first: that makes up an anonymous customer.
			await Purchases.logIn({ appUserID: userId });
		} else {
			await Purchases.configure({
				apiKey,
				appUserID: userId,
				deviceIdentifierCollectionMode: DEVICE_IDENTIFIER_COLLECTION_MODE.MANUAL_ONLY,
				shouldShowInAppMessagesAutomatically: false
			});
		}
		who = userId;
		products.clear(); // another person may be offered something else
	}

	async function restore(): Promise<StoreResult> {
		try {
			await Purchases.restorePurchases();
			return 'done';
		} catch (e) {
			return resultOf(e);
		}
	}

	return {
		connect(userId) {
			// One at a time, so that two pages asking at once cannot leave the wrong person connected.
			const next = connecting.catch(() => {}).then(() => connectNow(userId));
			connecting = next;
			return next;
		},

		leave() {
			const next = connecting.catch(() => {}).then(async () => {
				if (who === null) return;
				who = null;
				products.clear();
				// Otherwise the SDK would go on asking about the deleted id, and so make it again. It takes a random
				// id instead, which RevenueCat keeps a record of, as the privacy page says: the plugin has no way to
				// close the SDK. Should this fail, the server has had the customer deleted all the same.
				await Purchases.logOut().catch(() => {});
			});
			connecting = next;
			return next;
		},

		async plans() {
			const { current } = await Purchases.getOfferings();
			products.clear();
			const found: StorePlan[] = [];
			for (const { product } of current?.availablePackages ?? []) {
				const id = planOf(product);
				if (!id || products.has(id)) continue;
				products.set(id, product);
				found.push({
					id,
					price: basePlan(product)?.fullPricePhase?.price.formatted ?? product.priceString,
					perMonth: id === 'monthly' ? null : product.pricePerMonthString,
					trialDays: freeDays(freeOffer(product))
				});
			}
			return found;
		},

		async buy(id, { trial, from }) {
			const product = products.get(id);
			const option = product ? ((trial ? freeOffer(product) : null) ?? basePlan(product)) : null;
			if (!option) return 'failed';
			try {
				await Purchases.purchaseSubscriptionOption({
					subscriptionOption: option,
					// The new plan starts now and is first charged when what is already paid for ends.
					...(from ? { storeProductChangeInfo: {
						oldProductIdentifier: `${SUBSCRIPTION}:${from}`, replacementMode: STORE_REPLACEMENT_MODE.WITHOUT_PRORATION
					} } : {})
				});
				return 'done';
			} catch (e) {
				// This Google account already has it: reading it again says whose it is.
				if (String((e as { code?: unknown } | null)?.code ?? '') === ALREADY_PURCHASED) return restore();
				return resultOf(e);
			}
		},

		restore
	};
}
