import { derived, type Readable } from 'svelte/store';
import { hikeSession } from '$lib/hike/session.svelte';
import { isPremium, premiumAnswer, type PremiumAnswer } from './entitlement';

export type PhotoLimits = PremiumAnswer['limits'];

/**
 * What the account holds now and what Premium would allow it, or null where nothing is said of Premium: the server
 * says that the account cannot get it (or has never said otherwise), the account has it, or a hike is on.
 */
export const photoOffer: Readable<{ now: PhotoLimits; premium: PhotoLimits } | null> = derived(
	[premiumAnswer, isPremium, hikeSession],
	([$answer, $premium, $hike]) =>
		$answer?.premiumLimits && !$premium && $hike === null ? { now: $answer.limits, premium: $answer.premiumLimits } : null
);
