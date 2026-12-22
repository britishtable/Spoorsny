// Turn the recorder's log (shared from the phone) into battery and open-time numbers:
//
//   node scripts/read-recorder-log.mjs <log files…> [--gpx <exported recording>]
//
// The lines are written by TrackLog.java. The shared file holds the recording
// before and the current one, so numbers are kept per recording (each begins at a
// "start" line): the time between two walks is not part of either. The log holds
// no positions, so gaps between stored points are only measured with --gpx.
//
// A mark's ms counts from when the page started to load (navigation start): the
// app and WebView starting up before that is not in it. Coming back to a page
// that is still loaded sends no mark. Cold is a mark's first time in the app's
// process (process=first), warm a later one; older lines carry no process=, and
// for those cold is the first of the name on that UTC day.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

const BUDGET_PER_HOUR = 8;
const GAP_S = 60;
const LINE = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ) (\S+)(?: (.*))?$/;

/** @typedef {{ at: string, ms: number, kind: string, detail: string }} Entry */

/** @param {string} text @returns {Entry[]} the lines that can be read, oldest first */
function parse(text) {
	const entries = [];
	for (const line of text.split(/\r?\n/)) {
		const m = LINE.exec(line);
		if (!m) continue;
		const ms = Date.parse(m[1]);
		if (!Number.isNaN(ms)) entries.push({ at: m[1], ms, kind: m[2], detail: m[3] ?? '' });
	}
	return entries.sort((a, b) => a.ms - b.ms);
}

/** @param {Entry} entry @returns {Record<string, string>} its key=value pairs */
function pairs(entry) {
	return Object.fromEntries([...entry.detail.matchAll(/(\w+)=(\S+)/g)].map((m) => [m[1], m[2]]));
}

/** @param {Entry[]} entries @returns {Entry[][]} split before every "start" line */
function split(entries) {
	/** @type {Entry[][]} */
	const parts = [];
	for (const e of entries) {
		if (e.kind === 'start' || !parts.length) parts.push([]);
		parts[parts.length - 1].push(e);
	}
	return parts;
}

/** Marks and power lines can be written with nothing recording; these cannot. */
const RECORDING_KINDS = new Set(['start', 'resume', 'stop', 'battery', 'batch']);

/** @param {Entry[]} part */
function battery(part) {
	const readings = part.flatMap((e) => {
		if (e.kind !== 'battery') return [];
		const { level, charging } = pairs(e);
		return /^\d+$/.test(level ?? '') ? [{ ms: e.ms, level: Number(level), charging: charging === 'true' }] : [];
	});
	let drop = 0;
	let onBatteryMs = 0;
	for (let i = 1; i < readings.length; i++) {
		const a = readings[i - 1];
		const b = readings[i];
		if (a.charging || b.charging || b.level > a.level) continue;
		drop += a.level - b.level;
		onBatteryMs += b.ms - a.ms;
	}
	return { drop, onBatteryMs };
}

/** @param {number} drop @param {number} onBatteryMs */
function rate(drop, onBatteryMs) {
	return onBatteryMs > 0 ? { perHour: drop / (onBatteryMs / 3_600_000), onBatteryMs, drop } : null;
}

/** @param {string} gpx */
function gapsIn(gpx) {
	const times = [...gpx.matchAll(/<trkpt\b[^>]*?(?<!\/)>([\s\S]*?)<\/trkpt>/g)].flatMap((m) => {
		const at = /<time>\s*([^<\s]+)\s*<\/time>/.exec(m[1])?.[1];
		return at && !Number.isNaN(Date.parse(at)) ? [at] : [];
	});
	return times.slice(1).flatMap((at, i) => {
		const seconds = (Date.parse(at) - Date.parse(times[i])) / 1000;
		return seconds > GAP_S ? [{ from: times[i], seconds }] : [];
	});
}

/**
 * @param {string | string[]} input the log's text, or several files' texts (or lines) in any order
 * @param {string} [gpx] the recording as exported, for the gaps
 */
export function analyse(input, gpx) {
	const entries = parse(Array.isArray(input) ? input.join('\n') : input);
	const recordings = [];
	/** @type {Record<string, { cold: number[], warm: number[] }>} */
	const marks = {};
	/** @type {Set<string>} */
	const opened = new Set();
	/** @type {string[]} */
	const saverEvents = [];
	/** @type {{ from: string, to: string, open: boolean }[]} */
	const saverSpans = [];
	let maxBatchDelayMs = null;
	let drop = 0;
	let onBatteryMs = 0;

	for (const part of split(entries)) {
		const last = part[part.length - 1];
		const end = part.findLast((e) => e.kind === 'stop') ?? last;
		if (part.some((e) => RECORDING_KINDS.has(e.kind))) {
			const start = part.find((e) => e.kind === 'start') ?? part[0];
			const used = battery(part);
			drop += used.drop;
			onBatteryMs += used.onBatteryMs;
			recordings.push({ from: start.at, to: end.at, lengthMs: end.ms - start.ms, battery: rate(used.drop, used.onBatteryMs) });
		}

		/** @type {string | null} */
		let saverFrom = null;
		for (const e of part) {
			if (e.kind === 'mark') {
				const m = /^(\S+) (\d+)(?: process=(first|again))?$/.exec(e.detail);
				if (!m) continue;
				const [, name, ms, process] = m;
				const day = `${name} ${e.at.slice(0, 10)}`;
				const cold = process ? process === 'first' : !opened.has(day);
				(marks[name] ??= { cold: [], warm: [] })[cold ? 'cold' : 'warm'].push(Number(ms));
				opened.add(day);
			} else if (e.kind === 'batch') {
				const age = pairs(e).oldestAgeMs;
				if (/^-?\d+$/.test(age ?? '')) maxBatchDelayMs = Math.max(maxBatchDelayMs ?? 0, Number(age));
			} else if (e.kind === 'power') {
				const { saveMode } = pairs(e);
				if (saveMode === 'true') {
					saverEvents.push(e.at);
					saverFrom ??= e.at;
				} else if (saveMode === 'false' && saverFrom) {
					saverSpans.push({ from: saverFrom, to: e.at, open: false });
					saverFrom = null;
				}
			}
		}
		// Still on when the recording stopped, or its lines run out: nothing says when it went off.
		if (saverFrom) saverSpans.push({ from: saverFrom, to: end.at, open: true });
	}

	return {
		recordings,
		battery: rate(drop, onBatteryMs),
		gaps: gpx === undefined ? null : gapsIn(gpx),
		maxBatchDelayMs,
		marks,
		saverEvents,
		saverSpans
	};
}

/** @param {number} ms */
function duration(ms) {
	const minutes = Math.round(ms / 60_000);
	return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** @param {ReturnType<typeof rate>} b */
function batteryText(b) {
	if (!b) return 'not enough battery readings';
	const verdict = b.perHour > BUDGET_PER_HOUR ? 'over' : 'within';
	return `${b.perHour.toFixed(1)}% per hour: ${b.drop}% dropped over ${duration(b.onBatteryMs)} on battery (${verdict} the ${BUDGET_PER_HOUR}% budget)`;
}

/** @param {ReturnType<typeof analyse>} result @returns {string} what the script prints */
export function format(result) {
	const out = [];
	if (!result.recordings.length) out.push('No recording in the log');
	for (const r of result.recordings) {
		out.push(`Recording ${r.from} to ${r.to}: ${duration(r.lengthMs)}`, `  Battery: ${batteryText(r.battery)}`);
	}
	if (result.recordings.length !== 1) out.push(`Battery, all recordings: ${batteryText(result.battery)}`);

	if (!result.gaps) out.push(`Gaps over ${GAP_S} s: not measured (the log has no points; add --gpx <exported recording>)`);
	else if (!result.gaps.length) out.push(`Gaps over ${GAP_S} s: none`);
	else out.push(`Gaps over ${GAP_S} s: ${result.gaps.length}`, ...result.gaps.map((g) => `  ${Math.round(g.seconds)} s from ${g.from}`));

	const delay = result.maxBatchDelayMs;
	out.push(`Largest batch delay: ${delay === null ? 'no batches' : `${(delay / 1000).toFixed(1)} s`}`);

	const marks = Object.entries(result.marks);
	out.push(marks.length ? 'Marks, from page navigation start (cold = first in the app’s process):' : 'Marks: none');
	for (const [name, { cold, warm }] of marks) {
		const values = (/** @type {number[]} */ list) => (list.length ? `${list.join(', ')} ms` : 'none');
		out.push(`  ${name}: cold ${values(cold)}; warm ${values(warm)}`);
	}

	out.push(result.saverEvents.length ? 'Battery saver:' : 'Battery saver: never seen on');
	out.push(...result.saverEvents.map((at) => `  power saveMode=true at ${at}`));
	out.push(...result.saverSpans.map((s) => `  on from ${s.from} to ${s.to}${s.open ? ' (still on where the recording’s log ends)' : ''}`));
	return out.join('\n');
}

/** @param {string[]} args */
function main(args) {
	const files = [...args];
	const flag = files.indexOf('--gpx');
	const gpx = flag < 0 ? undefined : files.splice(flag, 2)[1];
	if (!files.length || (flag >= 0 && !gpx)) {
		console.error('Usage: node scripts/read-recorder-log.mjs <log files…> [--gpx <exported recording>]');
		process.exitCode = 1;
		return;
	}
	const read = (/** @type {string} */ file) => readFileSync(file, 'utf-8');
	console.log(format(analyse(files.map(read), gpx === undefined ? undefined : read(gpx))));
}

if (basename(process.argv[1] ?? '') === 'read-recorder-log.mjs') main(process.argv.slice(2));
