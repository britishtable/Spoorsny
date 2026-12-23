// Turns a day's forecast hours into at most three plain lines for a route page.
// Wind is mean wind in km/h; there are no gusts and no chance of rain.

export interface Hour {
	/** ISO instant, UTC. */
	time: string;
	tempC: number;
	windKmh: number;
	windFromDeg: number;
	lowCloudPct?: number;
	fogPct?: number;
	humidityPct?: number;
	rainMm?: number;
}

/** The winds a route is open to, and what to say about where. */
export interface Exposure {
	se?: boolean;
	nw?: boolean;
	note?: string;
}

export const STRONG_KMH = 35,
	DANGEROUS_KMH = 50,
	MIST_PCT = 70,
	HOT_C = 30;

const SOUTH_EASTER = 'south-easter';
const NORTH_WESTER = 'north-wester';

/** Cape Town's two named winds, from the direction they blow from. Used only for Cape Town's routes. */
export function windName(fromDeg: number): string | null {
	if (fromDeg >= 100 && fromDeg <= 170) return SOUTH_EASTER;
	if (fromDeg >= 280 && fromDeg <= 340) return NORTH_WESTER;
	return null;
}

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

/** The compass point a wind blows from, as a plain word ('south-east'). */
export function compassPoint(fromDeg: number): string {
	const deg = ((fromDeg % 360) + 360) % 360;
	return COMPASS[Math.round(deg / 45) % 8];
}

// South African time is UTC+2 all year.
const SAST_MS = 2 * 60 * 60 * 1000;

type LocalHour = Hour & { at: number };

/** The day's hours from 06:00 to 18:00 South African time, in order. */
function walkingHours(hours: Hour[], day: string): LocalHour[] {
	return hours
		.map((h) => ({ h, local: new Date(Date.parse(h.time) + SAST_MS) }))
		.filter(({ local }) => local.toISOString().startsWith(day))
		.map(({ h, local }) => ({ ...h, at: local.getUTCHours() + local.getUTCMinutes() / 60 }))
		.filter((h) => h.at >= 6 && h.at <= 18)
		.sort((a, b) => a.at - b.at);
}

function windLine(hours: LocalHour[], exposure?: Exposure, localNames = false): string | null {
	const worst = hours.reduce((a, b) => (b.windKmh > a.windKmh ? b : a));
	const kmh = Math.round(worst.windKmh);
	if (kmh <= STRONG_KMH) return null;

	// Exposure is marked against the two named winds, by the same bands, wherever the route is.
	const named = windName(worst.windFromDeg);
	const exposed =
		(named === SOUTH_EASTER && exposure?.se) || (named === NORTH_WESTER && exposure?.nw);
	const where = exposed && exposure?.note ? `: ${exposure.note}` : '';
	const strength = kmh > DANGEROUS_KMH ? 'Dangerous' : 'Strong';
	// The south-easter and the north-wester are Cape Town's names; elsewhere the wind is its compass point.
	const wind = localNames ? (named ?? 'wind') : `${compassPoint(worst.windFromDeg)} wind`;
	return `${strength} ${wind}, ${kmh} km/h at the top${where}.`;
}

function mistLine(hours: LocalHour[], topM: number): string | null {
	// Low cloud counts even where fog is reported: on a mountain it is the mist.
	const misty = hours.find((h) => (h.fogPct ?? 0) > MIST_PCT || (h.lowCloudPct ?? 0) > MIST_PCT);
	if (!misty) return null;

	const when = misty.at < 12 ? 'morning' : misty.at < 18 ? 'afternoon' : 'evening';
	// Down, never up: a height over the route's own top would say the route stays clear.
	return `Mist likely above ${Math.floor(topM / 100) * 100} m in the ${when}.`;
}

function heatLine(hours: LocalHour[]): string | null {
	const hot = hours.filter((h) => Math.round(h.tempC) > HOT_C);
	if (hot.length === 0) return null;

	const max = Math.round(Math.max(...hot.map((h) => h.tempC)));
	// The time goes with the temperature named, not with the first hot hour.
	const reached = hot.find((h) => Math.round(h.tempC) === max)!;
	const when = reached.at <= 12 ? 'by noon' : 'in the afternoon';
	return `Hot: ${max} °C ${when} on the way up.`;
}

/**
 * The lines for `day` ('YYYY-MM-DD'), worst first. Empty when the forecast has
 * no walking hours for that day, so that no data never reads as good weather.
 */
export function conditionLines(
	hours: Hour[],
	day: string,
	opts: {
		exposure?: Exposure;
		topM: number;
		landmarkName?: string;
		/** The route is in Cape Town, where the south-easter and the north-wester are said by name. */
		localWindNames?: boolean;
	}
): string[] {
	const walking = walkingHours(hours, day);
	if (walking.length === 0) return [];

	const lines = [
		windLine(walking, opts.exposure, opts.localWindNames),
		mistLine(walking, opts.topM),
		heatLine(walking)
	].filter((line): line is string => line !== null);
	return lines.length > 0 ? lines : ['Good walking weather.'];
}
