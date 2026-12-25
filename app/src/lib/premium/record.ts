import { get } from 'svelte/store';
import type { components } from '$lib/api/schema';
import { ask } from '$lib/friends/friends';
import { premiumAnswer } from './entitlement';

/** What the account keeps about its owner's Premium, for "Export my data". */
export type PremiumRecord = components['schemas']['PremiumRecord'];

/** Whether anything in it was put there: most accounts have nothing, and their file says nothing of Premium. */
function holdsAnything(r: PremiumRecord): boolean {
	return r.foundingTester || !!r.trialUsedAt || !!r.freeRegionGroup || r.showSupporterBadge === false
		|| [r.subscriptions, r.grants, r.testerCodes, r.billingEvents].some((list) => (list?.length ?? 0) > 0);
}

/**
 * The signed-in account's record, or undefined when there is nothing in it. `missing` is true when it
 * couldn't be fetched and this device knows there is one: nobody else is told of a record they don't have.
 */
export async function premiumRecord(): Promise<{ record?: PremiumRecord; missing: boolean }> {
	try {
		const r = (await ask((c) => c.GET('/api/v1/me/premium/record'))) as PremiumRecord;
		return { record: holdsAnything(r) ? r : undefined, missing: false };
	} catch {
		const last = get(premiumAnswer);
		return {
			missing: !!last && (last.premium || last.foundingTester || !last.trialAvailable || !!last.state || !!last.freeRegionGroup)
		};
	}
}
