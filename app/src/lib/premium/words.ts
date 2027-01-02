import type { PremiumAnswer } from './entitlement';
import type { StorePlan } from './store';

/** What the Premium page, the notice and the Account page say. No price is written here: it comes from the store. */

const DAY_MS = 24 * 60 * 60 * 1000;
/** The notice and the email both come this long before a free week's first charge. */
export const REMIND_MS = 2 * DAY_MS;

/**
 * What Premium gives, and whether this version of the app has it. A line is shown only once it does:
 * the region limit, the photo limits and the badge each switch their own on when they are built.
 */
export const EXTRAS: { text: string; ready: boolean }[] = [
	{ text: 'Every offline region, with its updates', ready: true },
	{ text: '100 photos on a hike, and 5 GB for them all', ready: true },
	{ text: 'A supporter badge beside your name', ready: true }
];
const REGION_LIMIT = EXTRAS[0].ready;

export const FREE: string[] = [
	'The online map and every written guide',
	REGION_LIMIT ? 'One offline region, with its updates' : 'Offline maps',
	'Recording your hikes, and the route planner',
	'Closures and fire notices',
	'The forecast, conditions and turn-back time',
	'Friends, reviews and search',
	'Exporting your data'
];

const dayWords = new Intl.DateTimeFormat('en-ZA', { day: 'numeric', month: 'long', timeZone: 'Africa/Johannesburg' });
const dayYear = new Intl.DateTimeFormat('en-ZA', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Johannesburg' });
/** "14 March", with the year when it is more than ten months off. */
export function day(iso: string, now: number): string {
	const t = Date.parse(iso);
	return (t - now > 300 * DAY_MS ? dayYear : dayWords).format(t);
}

const year = (p: StorePlan) => p.id !== 'monthly';
export const priceLine = (p: StorePlan): string => `${p.price} a ${year(p) ? 'year' : 'month'}`;

/** The whole of the terms, under the plans and never behind a tap. `trial`: this person gets the free days. */
export function terms(p: StorePlan, trial: boolean): string {
	const each = `Renews each ${year(p) ? 'year' : 'month'}. Cancel any time in Google Play.`;
	return trial && p.trialDays
		? `${p.trialDays} days free, then ${priceLine(p)} until you cancel. ${each} We'll remind you two days before the first charge.`
		: `${priceLine(p)} until you cancel. ${each}`;
}

/** Whether the account has something to manage, or may buy: what decides if Premium is mentioned to it at all. */
export function concerns(a: PremiumAnswer | null): boolean {
	return a !== null && (a.premium || a.state != null || (a.canBuy && a.playAvailable === true));
}

/** What a subscriber is told, or null for someone with no subscription. */
export function standing(a: PremiumAnswer, now: number): { plan: string; says: string } | null {
	if (a.state == null || a.state === 'EXPIRED' || a.state === 'REVOKED') return null;
	const plan = a.plan === 'MONTHLY' ? 'Monthly plan' : a.plan === 'YEARLY_TESTER' ? 'Yearly plan, closed tester price' : 'Yearly plan';
	const play = a.source === 'PLAY';
	// The subscription's own date: a tester's free Premium may run past it.
	const till = (a.state === 'GRACE' ? a.graceEndsAt : null) ?? a.periodEnd ?? a.until;
	const on = till ? day(till, now) : null;
	const late = till != null && Date.parse(till) < now;
	const says = (() => {
		switch (a.state) {
			case 'TRIAL':
				return `Your free week ends on ${on}. ${play ? 'Google Play charges you' : "You'll be charged"} then, unless you cancel before.`;
			case 'CANCELLED':
				return `You've cancelled. Premium stays on until ${on}${a.trial ? ", and you won't be charged" : ''}.`;
			case 'GRACE':
				return `${play ? "Google Play couldn't" : "We couldn't"} take your payment. Premium stays on until ${on}. ${play ? 'Fix the payment in Google Play' : 'Update your card'} to keep it.`;
			case 'ON_HOLD':
				return "Google Play couldn't take your payment, so Premium is off. Fix the payment in Google Play and it comes back by itself.";
			default:
				return on && !late ? `Renews on ${on}.` : 'Your subscription is being renewed. This can take a few hours.';
		}
	})();
	return { plan, says };
}

/** In place of the plain limit, where Premium allows more. `n`: how many are there, more than the limit where Premium has ended. */
export const photosFull = (n: number, allowed: number, onPlace = false): string =>
	`${n} photos on this ${onPlace ? 'place' : 'hike'}. Premium allows ${allowed}.`;
const size = (bytes: number) => (bytes >= 1e9 ? `${Math.round(bytes / 1e8) / 10} GB` : `${Math.round(bytes / 1e6)} MB`);
/** The same for the space the account's photos take. */
export const spaceFull = (now: number, allowed: number): string =>
	`Your photos fill the ${size(now)} an account can keep. Premium allows ${size(allowed)}.`;

/** The offline-region limit, as the spec words it. Names come from `groupName`. */
export const MORE_MAPS = 'Offline maps beyond your free one are part of Premium.';

/** What opens in place of a second region's download. `free`: null where no free map was ever chosen. */
export const secondRegion = (free: string | null): string =>
	`${free ? `Your free offline map is ${free}.` : 'One offline map is free.'} Premium keeps every region on your phone.`;

/** Asked before the free map changes. `pauses`: what is then paused on this phone, or null for nothing. */
export const changeFree = (to: string, pauses: string | null, again: string): string =>
	`Make ${to} your free offline map?${pauses ? ` ${pauses} will be paused on this phone.` : ''} You can change again after ${again}.`;

interface Lapse { limit: boolean; premium: boolean; pausedGroups: string[]; endedAt: string | null; stayUntil: string | null }
const bound = (s: Lapse) => s.limit && !s.premium;
const toCome = (s: Lapse, now: number) => s.stayUntil !== null && Date.parse(s.stayUntil) > now && !s.pausedGroups.length;

/** Downloaded maps' line while the maps beyond the free one still work, or null. */
export function stayLine(s: Lapse, now: number): string | null {
	if (!bound(s) || !toCome(s, now)) return null;
	return `${s.endedAt ? `Premium ended on ${day(s.endedAt, now)}.` : MORE_MAPS} These maps stay on this phone until ${day(s.stayUntil!, now)}.`;
}

/** The notice that Premium ended, said once for each time it does; null when no map is touched by it. */
export function endedNotice(s: Lapse, now: number): Notice | null {
	if (!bound(s) || !s.endedAt || !(s.pausedGroups.length || toCome(s, now))) return null;
	const others = s.pausedGroups.length
		? 'Your other maps are paused, not deleted.'
		: `Your other maps work with no signal until ${day(s.stayUntil!, now)}, and are then paused, not deleted.`;
	return { key: s.endedAt, text: `Premium ended on ${day(s.endedAt, now)}. One offline map stays free. ${others}` };
}

/** The no-signal notice's one line more, for a map that is on the phone and paused. */
export const pausedWhy = (s: Pick<Lapse, 'endedAt'>): string =>
	s.endedAt ? 'It is paused because Premium ended.' : 'It is paused because it is beyond your free offline map.';

export interface Notice { key: string; text: string }
/** The one notice shown away from the Premium page: a first charge two days off, or a payment that failed. */
export function noticeFor(a: PremiumAnswer | null, now: number): Notice | null {
	if (!a || a.source !== 'PLAY') return null;
	if (a.state === 'TRIAL' && a.willRenew && a.periodEnd) {
		const left = Date.parse(a.periodEnd) - now;
		return left > 0 && left <= REMIND_MS
			? { key: `trial:${a.periodEnd}`, text: `Your free week of Premium ends on ${day(a.periodEnd, now)}. Google Play charges you then, unless you cancel before.` }
			: null;
	}
	if (a.state === 'GRACE' || a.state === 'ON_HOLD') {
		return { key: 'payment', text: a.state === 'GRACE' ? "Google Play couldn't take your payment for Premium." : "Premium is off: Google Play couldn't take your payment." };
	}
	return null;
}
