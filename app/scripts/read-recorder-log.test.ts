import { describe, expect, it } from 'vitest';
import { analyse, format } from './read-recorder-log.mjs';

const line = (time: string, rest: string, day = '2026-12-22') => `${day}T${time}Z ${rest}`;
const battery = (time: string, level: number, charging = false, day?: string) =>
	line(time, `battery level=${level} charging=${charging} screen=off`, day);
const log = (...lines: string[]) => lines.join('\n') + '\n';

const HOUR = 3_600_000;

describe('reading a recorder log', () => {
	const older = log(line('06:00:00', 'start by=app stepM=15.0 points=0'), battery('06:00:00', 90), battery('07:00:00', 85), line('07:00:00', 'stop points=200'));
	const newer = log(line('10:00:00', 'start by=app stepM=15.0 points=0'), battery('10:00:00', 80), battery('10:30:00', 77), line('10:30:00', 'stop points=90'));

	it('puts the two files of a rotation in time order, whichever comes first', () => {
		const result = analyse([newer, older]);
		expect(result).toEqual(analyse([older, newer]));
		expect(result.recordings.map((r) => r.lengthMs)).toEqual([HOUR, HOUR / 2]);
	});

	it('does not count the time or the drain between two recordings', () => {
		// 5% in the first hour and 3% in the next half hour: 8% over 1.5 h.
		expect(analyse([older, newer]).battery?.perHour).toBeCloseTo(8 / 1.5, 10);
	});

	it('takes the shared file, with its == headers', () => {
		const shared = `== log.prev.txt\n${older}== log.txt\n${newer}`;
		expect(analyse(shared)).toEqual(analyse([older, newer]));
	});

	it('leaves the charging span out of % per hour', () => {
		const result = analyse(
			log(
				battery('10:00:00', 100),
				battery('10:50:00', 93),
				battery('11:00:00', 93, true),
				battery('11:10:00', 93),
				battery('12:00:00', 86)
			)
		);
		expect(result.recordings[0].lengthMs).toBe(2 * HOUR);
		expect(result.battery?.onBatteryMs).toBe(100 * 60_000);
		expect(result.battery?.perHour).toBeCloseTo(8.4, 10);
		expect(format(result)).toContain('8.4% per hour: 14% dropped over 1 h 40 min on battery (over the 8% budget)');
	});

	it('leaves out a charge shorter than the gap between readings', () => {
		// The connect and disconnect readings; without them 10:00 to 10:15 nets a 2% drop over 15 min.
		const result = analyse(
			log(battery('10:00:00', 80), battery('10:04:00', 76, true), battery('10:10:00', 79), battery('10:15:00', 78))
		);
		expect(result.battery).toEqual({ perHour: 12, onBatteryMs: 5 * 60_000, drop: 1 });
	});

	it('ignores a reading with no level, rather than counting it', () => {
		const unknown = line('10:30:00', 'battery level=unknown charging=true screen=off');
		const result = analyse(log(battery('10:00:00', 90), unknown, battery('11:00:00', 84)));
		expect(result.battery).toEqual({ perHour: 6, onBatteryMs: HOUR, drop: 6 });
	});

	it('leaves a rise out, and calls 8% per hour within budget', () => {
		const result = analyse(log(battery('10:00:00', 50), battery('11:00:00', 60), battery('12:00:00', 52)));
		expect(result.battery).toEqual({ perHour: 8, onBatteryMs: HOUR, drop: 8 });
		expect(format(result)).toContain('(within the 8% budget)');
	});

	it.each([
		['one reading', log(battery('10:00:00', 100))],
		['only charging readings', log(battery('10:00:00', 50, true), battery('11:00:00', 60, true))]
	])('says so when there is %s', (_, text) => {
		const result = analyse(text);
		expect(result.battery).toBeNull();
		expect(format(result)).toContain('not enough battery readings');
	});

	it('reports marks by name, the first of each UTC day as cold', () => {
		const result = analyse(
			log(
				line('08:00:00', 'mark map-style-loaded 2100'),
				line('08:00:02', 'mark map-first-idle 3400'),
				line('09:00:00', 'mark map-style-loaded 700'),
				line('07:00:00', 'mark map-style-loaded 1900', '2026-12-23')
			)
		);
		expect(result.marks).toEqual({
			'map-style-loaded': { cold: [2100, 1900], warm: [700] },
			'map-first-idle': { cold: [3400], warm: [] }
		});
		expect(format(result)).toContain('map-style-loaded: cold 2100, 1900 ms; warm 700 ms');
		expect(result.recordings).toEqual([]);
	});

	it('takes cold and warm from process= where the line has it', () => {
		const result = analyse(
			log(
				line('08:00:00', 'mark map-first-idle 900 process=again'),
				line('09:00:00', 'mark map-first-idle 3000 process=first'),
				line('10:00:00', 'mark map-first-idle 3100 process=first'),
				line('11:00:00', 'mark map-first-idle 800')
			)
		);
		expect(result.marks).toEqual({ 'map-first-idle': { cold: [3000, 3100], warm: [900, 800] } });
	});

	it('reports the largest batch delay', () => {
		const result = analyse(
			log(
				line('10:00:00', 'batch size=3 oldestAgeMs=95000 newestAgeMs=400 kept=3'),
				line('10:05:00', 'batch size=1 oldestAgeMs=800 newestAgeMs=800 kept=1')
			)
		);
		expect(result.maxBatchDelayMs).toBe(95000);
		expect(format(result)).toContain('Largest batch delay: 95.0 s');
	});

	it('lists battery saver events and spans', () => {
		const power = (time: string, on: boolean) => line(time, `power saveMode=${on} unrestricted=true idle=false`);
		const result = analyse(
			log(power('10:00:00', false), power('10:10:00', true), power('10:20:00', true), power('10:30:00', false), power('11:00:00', true), battery('11:15:00', 40))
		);
		expect(result.saverEvents).toEqual(['2026-12-22T10:10:00Z', '2026-12-22T10:20:00Z', '2026-12-22T11:00:00Z']);
		expect(result.saverSpans).toEqual([
			{ from: '2026-12-22T10:10:00Z', to: '2026-12-22T10:30:00Z', open: false },
			{ from: '2026-12-22T11:00:00Z', to: '2026-12-22T11:15:00Z', open: true }
		]);
		expect(format(result)).toContain('power saveMode=true at 2026-12-22T10:10:00Z');
	});

	it('ends a battery saver span still open at the recording’s stop line', () => {
		const result = analyse(
			log(
				line('10:00:00', 'start by=app stepM=15.0 points=0'),
				line('10:10:00', 'power saveMode=true unrestricted=true idle=false'),
				line('10:30:00', 'stop points=90'),
				line('12:00:00', 'mark map-first-idle 3000 process=again')
			)
		);
		expect(result.saverSpans).toEqual([{ from: '2026-12-22T10:10:00Z', to: '2026-12-22T10:30:00Z', open: true }]);
	});

	it('still measures the battery while the WebView is frozen and sends no marks', () => {
		const result = analyse(
			log(
				line('10:00:00', 'start by=app stepM=15.0 points=0'),
				line('10:00:01', 'mark map-first-idle 3000'),
				battery('10:00:01', 90),
				battery('10:15:00', 88),
				battery('10:47:00', 85),
				battery('12:00:01', 76),
				line('12:00:01', 'stop points=400')
			)
		);
		expect(result.battery?.perHour).toBeCloseTo(7, 10);
		expect(result.marks).toEqual({ 'map-first-idle': { cold: [3000], warm: [] } });
	});

	it('skips what it does not know or cannot read', () => {
		const result = analyse(log('garbage', '', line('10:00:00', 'availability off'), '2026-13-99T10:00:00Z battery level=1', line('10:00:00', 'mark broken'), line('10:00:00', 'battery level=x')) + '2026-12-22T10:0');
		expect(result.battery).toBeNull();
		expect(result.marks).toEqual({});
		expect(format(analyse(''))).toContain('No recording in the log');
	});
});

describe('gaps between stored points', () => {
	// Positions are made up.
	const point = (time: string) => `<trkpt lat="-30.001" lon="20.002"><ele>10</ele><time>2026-12-22T${time}.000Z</time></trkpt>`;
	const gpx = `<gpx><wpt lat="-30" lon="20"><time>2026-12-22T00:00:00.000Z</time></wpt><trk><trkseg>
		${point('10:00:00')}${point('10:00:30')}${point('10:01:30')}${point('10:04:00')}
		</trkseg></trk></gpx>`;

	it('lists those over 60 s from the exported GPX', () => {
		const result = analyse('', gpx);
		expect(result.gaps).toEqual([{ from: '2026-12-22T10:01:30.000Z', seconds: 150 }]);
		expect(format(result)).toContain('150 s from 2026-12-22T10:01:30.000Z');
	});

	it('says when none are over 60 s', () => {
		expect(format(analyse('', `${point('10:00:00')}${point('10:01:00')}`))).toContain('Gaps over 60 s: none');
	});

	it('says they were not measured without a GPX', () => {
		const result = analyse('');
		expect(result.gaps).toBeNull();
		expect(format(result)).toContain('not measured');
	});
});
