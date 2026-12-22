const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;

/**
 * How long ago `fromIso` was, in plain words: "just now", "12 minutes ago", "3 hours ago",
 * "yesterday", "3 days ago" or "2 weeks ago". A time a little ahead of `now` (another
 * device's clock) reads as "just now".
 */
export function formatAge(fromIso: string, now: Date): string {
	const then = Date.parse(fromIso);
	if (Number.isNaN(then)) return 'at an unknown time';
	const ms = now.getTime() - then;
	if (ms < MINUTE) return 'just now';
	if (ms < HOUR) return plural(Math.floor(ms / MINUTE), 'minute');
	if (ms < DAY) return plural(Math.floor(ms / HOUR), 'hour');
	if (ms < 2 * DAY) return 'yesterday';
	if (ms < 14 * DAY) return plural(Math.floor(ms / DAY), 'day');
	return plural(Math.floor(ms / (7 * DAY)), 'week');
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const sameDay = (a: Date, b: Date) =>
	a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/**
 * When something kept on the phone was read, in the phone's own time: "as of 07:40 today",
 * "as of 19:05 yesterday" or "as of 3 Dec, 09:00". Offline lists show it, so an old read is
 * never taken for a fresh one.
 */
export function formatAsOf(fromIso: string, now: Date): string {
	const t = Date.parse(fromIso);
	if (Number.isNaN(t)) return 'as of an unknown time';
	const d = new Date(t);
	const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
	if (sameDay(d, now)) return `as of ${hm} today`;
	const y = new Date(now);
	y.setDate(y.getDate() - 1);
	if (sameDay(d, y)) return `as of ${hm} yesterday`;
	return `as of ${d.getDate()} ${MONTHS[d.getMonth()]}, ${hm}`;
}
