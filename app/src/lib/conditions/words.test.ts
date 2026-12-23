import { describe, expect, it } from 'vitest';
import { compassPoint, conditionLines, windName, type Hour } from './words';

const DAY = '2026-12-22';

/** A quiet hour at the given Johannesburg time on DAY (UTC+2). */
function at(localHour: number, extra: Partial<Hour> = {}, day = DAY): Hour {
	const time = new Date(Date.parse(`${day}T00:00:00Z`) + (localHour - 2) * 3600_000).toISOString();
	return { time, tempC: 20, windKmh: 10, windFromDeg: 135, lowCloudPct: 0, ...extra };
}

const lines = (hours: Hour[], opts: Partial<Parameters<typeof conditionLines>[2]> = {}) =>
	conditionLines(hours, DAY, { topM: 800, localWindNames: true, ...opts });

const exposure = { se: true, note: 'exposed on the contour path' };

describe('windName', () => {
	it('names the south-easter from 100 to 170 degrees', () => {
		expect([100, 135, 170].map(windName)).toEqual(Array(3).fill('south-easter'));
	});
	it('names the north-wester from 280 to 340 degrees', () => {
		expect([280, 300, 340].map(windName)).toEqual(Array(3).fill('north-wester'));
	});
	it('names nothing else', () => {
		expect([0, 99, 171, 225, 279, 341].map(windName)).toEqual(Array(6).fill(null));
	});
});

describe('conditionLines: wind', () => {
	const se = at(10, { windKmh: 45, windFromDeg: 135 });

	it('adds the exposure note when the route is exposed to this wind', () => {
		expect(lines([se], { exposure })).toEqual([
			'Strong south-easter, 45 km/h at the top: exposed on the contour path.'
		]);
	});
	it('says the shorter line without exposure', () => {
		expect(lines([se])).toEqual(['Strong south-easter, 45 km/h at the top.']);
	});
	it('leaves the note out when the exposure is to the other wind', () => {
		expect(lines([se], { exposure: { nw: true, note: 'open ridge' } })).toEqual([
			'Strong south-easter, 45 km/h at the top.'
		]);
	});
	it('names the north-wester', () => {
		expect(lines([at(10, { windKmh: 36, windFromDeg: 300 })])).toEqual([
			'Strong north-wester, 36 km/h at the top.'
		]);
	});
	it('says strong wind from any other direction', () => {
		expect(lines([at(10, { windKmh: 40, windFromDeg: 225 })], { exposure })).toEqual([
			'Strong wind, 40 km/h at the top.'
		]);
	});
	it('says dangerous over 50 km/h', () => {
		const hour = at(10, { windKmh: 55 });
		expect(lines([hour], { exposure })).toEqual([
			'Dangerous south-easter, 55 km/h at the top: exposed on the contour path.'
		]);
		expect(lines([hour])).toEqual(['Dangerous south-easter, 55 km/h at the top.']);
	});
	it('calls exactly 50 km/h strong, not dangerous', () => {
		expect(lines([at(10, { windKmh: 50 })])).toEqual([
			'Strong south-easter, 50 km/h at the top.'
		]);
	});
	it('takes the windiest walking hour, rounded', () => {
		expect(lines([at(8, { windKmh: 38 }), at(14, { windKmh: 44.6 })])).toEqual([
			'Strong south-easter, 45 km/h at the top.'
		]);
	});
	it('needs more than 35 km/h', () => {
		expect(lines([at(10, { windKmh: 35 })])).toEqual(['Good walking weather.']);
	});
});

describe('conditionLines: mist', () => {
	it('reads low cloud when fog is absent', () => {
		expect(lines([at(8, { lowCloudPct: 80, humidityPct: 95 })])).toEqual([
			'Mist likely above 800 m in the morning.'
		]);
	});
	it('reads fog when present', () => {
		expect(lines([at(13, { fogPct: 75 })])).toEqual(['Mist likely above 800 m in the afternoon.']);
	});
	it('reads low cloud when fog is present but thin', () => {
		expect(lines([at(18, { fogPct: 0, lowCloudPct: 90 })])).toEqual([
			'Mist likely above 800 m in the evening.'
		]);
	});
	it('names the first misty period', () => {
		expect(lines([at(15, { lowCloudPct: 90 }), at(11, { lowCloudPct: 90 })])).toEqual([
			'Mist likely above 800 m in the morning.'
		]);
	});
	it('rounds the top to the nearest 100 m', () => {
		expect(lines([at(8, { lowCloudPct: 90 })], { topM: 1086 })).toEqual([
			'Mist likely above 1000 m in the morning.'
		]);
	});
	it('needs more than 70 percent', () => {
		expect(lines([at(8, { lowCloudPct: 70, fogPct: 70, humidityPct: 100 })])).toEqual([
			'Good walking weather.'
		]);
	});
});

describe('conditionLines: heat', () => {
	it('says by noon when it is hot by 12:00', () => {
		expect(lines([at(12, { tempC: 33 }), at(14, { tempC: 32 })])).toEqual([
			'Hot: 33 °C by noon on the way up.'
		]);
	});
	it('says in the afternoon when it gets hot later', () => {
		expect(lines([at(12, { tempC: 29 }), at(15, { tempC: 34.4 })])).toEqual([
			'Hot: 34 °C in the afternoon on the way up.'
		]);
	});
	it('times the maximum, not the first hot hour', () => {
		expect(lines([at(11, { tempC: 31 }), at(15, { tempC: 38 })])).toEqual([
			'Hot: 38 °C in the afternoon on the way up.'
		]);
	});
	it('does not count 30.4 degrees as hot', () => {
		expect(lines([at(12, { tempC: 30.4 })])).toEqual(['Good walking weather.']);
	});
	it('needs more than 30 degrees', () => {
		expect(lines([at(12, { tempC: 30 })])).toEqual(['Good walking weather.']);
	});
});

describe('conditionLines: the day', () => {
	const bad = { windKmh: 60, tempC: 38, lowCloudPct: 100 };

	it('lists worst first', () => {
		expect(lines([at(8, { windKmh: 45, tempC: 33, lowCloudPct: 90 })])).toEqual([
			'Strong south-easter, 45 km/h at the top.',
			'Mist likely above 800 m in the morning.',
			'Hot: 33 °C by noon on the way up.'
		]);
	});
	it('counts only walking hours, 06:00 to 18:00 in Johannesburg', () => {
		expect(lines([at(5, bad), at(10), at(19, bad)])).toEqual(['Good walking weather.']);
		expect(lines([at(6, { windKmh: 40 })])).toEqual(['Strong south-easter, 40 km/h at the top.']);
	});
	it('counts only the given day', () => {
		expect(lines([at(10), at(10, bad, '2026-12-23'), at(10, bad, '2026-12-21')])).toEqual([
			'Good walking weather.'
		]);
	});
	it('says nothing when there is no forecast for the day', () => {
		expect(lines([at(10, bad, '2026-12-23')])).toEqual([]);
	});
});

describe('conditionLines: wind outside Cape Town', () => {
	const outside = { localWindNames: false };

	it('says the compass point, never the south-easter or the north-wester', () => {
		expect(lines([at(10, { windKmh: 45, windFromDeg: 135 })], outside)).toEqual(['Strong south-east wind, 45 km/h at the top.']);
		expect(lines([at(10, { windKmh: 55, windFromDeg: 300 })], outside)).toEqual(['Dangerous north-west wind, 55 km/h at the top.']);
		expect(lines([at(10, { windKmh: 45, windFromDeg: 225 })], outside)).toEqual(['Strong south-west wind, 45 km/h at the top.']);
	});

	it('is the plain compass wording unless the route is said to be in Cape Town', () => {
		expect(conditionLines([at(10, { windKmh: 45, windFromDeg: 135 })], DAY, { topM: 800 })).toEqual(['Strong south-east wind, 45 km/h at the top.']);
	});

	it('still adds the exposure note for the same bands of wind', () => {
		expect(lines([at(10, { windKmh: 45, windFromDeg: 135 })], { ...outside, exposure })).toEqual([
			'Strong south-east wind, 45 km/h at the top: exposed on the contour path.'
		]);
	});
});

describe('compassPoint', () => {
	it('rounds to the nearest of eight points', () => {
		expect([0, 22, 23, 90, 135, 180, 225, 270, 315, 338, 360, -45].map(compassPoint)).toEqual([
			'north', 'north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north', 'north-west'
		]);
	});
});
