/**
 * Is the phone ready to go offline: one plain line for each thing, with the way to put it right
 * where there is one. It only informs: nothing here holds up the start of a hike. A thing that
 * cannot be known gets no line, rather than a guess.
 */
import { ageText, type Forecast } from '$lib/map/forecast';
import type { RegionPackState } from '$lib/map/region-packs';
import type { Point3 } from '$lib/map/profile';
import { MORE_MAPS } from '$lib/premium/words';
import type { PositionProblem } from '$lib/position/source';
import type { RecordingHealth } from '$lib/track/health';

export type ReadyLine = {
  id: 'map' | 'route' | 'forecast' | 'location' | 'recorder' | 'battery';
  ok: boolean;
  text: string;
  fix?: { label: string; run: () => Promise<void> };
  /** What the text says is part of Premium: "See Premium" follows it. */
  premium?: true;
};

type Run = () => Promise<void>;

export interface ReadyInput {
  native: boolean;
  /** The route's region on this phone; null when there is no region or nothing is known yet. */
  pack: RegionPackState | null;
  packBytes: number | null;
  /** The region's map may not be downloaded or updated without Premium. */
  beyondFree?: boolean;
  routeSaved: boolean;
  /** null: none saved. Left undefined: the route has no height to ask for one at, so nothing is said. */
  forecast: Forecast | null | undefined;
  now: number;
  /** null: on and precise. 'prompt': not asked for yet. Left undefined: not known, so nothing is said. */
  position: PositionProblem | 'prompt' | null | undefined;
  health: RecordingHealth | null;
  battery: number | null;
  /** What the buttons do. A line with no function for its fix has no button. */
  fixes?: { download?: Run; updateForecast?: Run; settings?: Run; allow?: Run };
}

const LOW_BATTERY = 30;

const LOCATION: Record<PositionProblem, string> = {
  approximate: 'Location is approximate',
  denied: 'Location is not allowed',
  off: 'Location is switched off',
  unavailable: 'Location not found yet',
  insecure: 'Location needs a secure (https) page'
};

const fix = (label: string, run: Run | undefined) => (run ? { fix: { label, run } } : {});

function mapLine({ native, pack, packBytes, beyondFree, fixes }: ReadyInput): ReadyLine | null {
  if (!native) return { id: 'map', ok: true, text: 'Map needs a connection on the website' };
  if (!pack || pack.status === 'unknown') return null;
  const size = packBytes ? ` (${Math.round(packBytes / 1_000_000)} MB)` : '';
  const download = fix('Download', fixes?.download);
  const premium = (text: string): ReadyLine => ({ id: 'map', ok: false, text: `${text} ${MORE_MAPS}`, premium: true });
  if (pack.status === 'paused') {
    const text = "This region's map is paused.";
    return beyondFree ? premium(text) : { id: 'map', ok: false, text };
  }
  if (pack.status === 'ready')
    return pack.updateTo
      ? { id: 'map', ok: false, text: `Map update available${size}`, ...download }
      : { id: 'map', ok: true, text: 'Map downloaded' };
  if (pack.status === 'downloading')
    return { id: 'map', ok: false, text: `Map downloading, ${Math.round(pack.progress * 100)}%` };
  if (beyondFree) return premium("This region's map is not on this phone.");
  return { id: 'map', ok: false, text: `Map not downloaded${size}`, ...download };
}

function locationLine({ native, position, fixes }: ReadyInput): ReadyLine | null {
  if (position === undefined) return null;
  if (position === null) return { id: 'location', ok: true, text: 'Location on and precise' };
  if (position === 'prompt') return { id: 'location', ok: true, text: 'Start hike will ask for location' };
  // Spoorsny's page in the phone's settings holds its permission, not the phone's location switch.
  const inSettings = native && (position === 'approximate' || position === 'denied');
  return { id: 'location', ok: false, text: LOCATION[position], ...fix('Settings', inSettings ? fixes?.settings : undefined) };
}

/** The first thing needsAttention would stop for, in the order RecordCheck lists them. */
function recorderLine({ health, fixes }: ReadyInput): ReadyLine | null {
  if (!health) return null;
  const not = (text: string, f = {}): ReadyLine => ({ id: 'recorder', ok: false, text, ...f });
  if (!health.batteryUnrestricted) return not('Set battery use to Unrestricted', fix('Open battery settings', fixes?.settings));
  if (!health.notifications) return not('Allow notifications', fix('Allow', fixes?.allow));
  if (health.powerSave) return not('Power saving is on. It can pause location with the screen off.');
  return { id: 'recorder', ok: true, text: 'Recorder ready' };
}

export function readyLines(input: ReadyInput): ReadyLine[] {
  const { native, routeSaved, forecast, now, battery, fixes } = input;
  const location = locationLine(input);
  if (!native) return [mapLine(input), location].filter((l): l is ReadyLine => l !== null);
  const lines: (ReadyLine | null)[] = [
    mapLine(input),
    { id: 'route', ok: routeSaved, text: routeSaved ? 'Route and write-up saved' : 'Route and write-up not saved' },
    forecast === undefined
      ? null
      : forecast
        ? { id: 'forecast', ok: true, text: `Forecast saved, from ${ageText(forecast.fetchedAt, now)}` }
        : { id: 'forecast', ok: false, text: 'No forecast saved', ...fix('Update', fixes?.updateForecast) },
    location,
    recorderLine(input),
    battery === null
      ? null
      : battery < LOW_BATTERY
        ? { id: 'battery', ok: false, text: `Battery ${battery}%: charge before you go` }
        : { id: 'battery', ok: true, text: `Battery ${battery}%` }
  ];
  return lines.filter((l): l is ReadyLine => l !== null);
}

/** The line's highest point, which is where the route's forecast is asked for. Null with no heights. */
export function routeTop(line: Point3[]): { lat: number; lon: number; altM: number } | null {
  let top: { lat: number; lon: number; altM: number } | null = null;
  for (const [lon, lat, altM] of line) {
    if (altM !== undefined && (!top || altM > top.altM)) top = { lat, lon, altM };
  }
  return top;
}
