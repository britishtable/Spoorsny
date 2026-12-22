import { writable } from 'svelte/store';
import { pointReadout } from './guidance';
import type { Fix } from '$lib/position/source';

/**
 * How to turn the sheet's true bearings into compass ones, from the region's declination
 * (east positive: true = magnetic + declination).
 */
export function declinationText(declination: number): string {
  const d = Math.round(Math.abs(declination));
  if (d === 0) return 'Compass and true bearings agree here to within a degree.';
  return declination < 0
    ? `On a compass, add about ${d}° (declination here is about ${d}° west).`
    : `On a compass, subtract about ${d}° (declination here is about ${d}° east).`;
}

function dms(v: number, pos: string, neg: string): string {
  // Rounded to tenths of a second first, so 59.96" carries into the minute instead of printing 60.0".
  const tenths = Math.round(Math.abs(v) * 36000);
  const d = Math.floor(tenths / 36000);
  const m = Math.floor((tenths % 36000) / 600);
  const s = (tenths % 600) / 10;
  return `${d}°${String(m).padStart(2, '0')}'${s.toFixed(1).padStart(4, '0')}"${v < 0 ? neg : pos}`;
}

/** A position as it is read out over a phone: 33°29'45.6"S 19°23'05.5"E. */
export function toDMS(lat: number, lon: number): string {
  return `${dms(lat, 'N', 'S')} ${dms(lon, 'E', 'W')}`;
}

type Place = { name: string; lon: number; lat: number; note?: string };

/** The closest place to a position, with distance and bearing from it. */
export function nearest<T extends Place>(places: T[], from: { lon: number; lat: number }) {
  let best: (T & { metres: number; distance: string; bearing: string }) | null = null;
  for (const p of places) {
    const r = pointReadout(from, p);
    if (!best || r.metres < best.metres) best = { ...p, metres: r.metres, distance: r.distance, bearing: r.bearing };
  }
  return best;
}

/** An sms: link with the position, so it can go out with one bar of signal and no data. */
export function smsHref(fix: Fix, near: string | null, now = Date.now()): string {
  const t = new Date(fix.at);
  const sameDay = t.toDateString() === new Date(now).toDateString();
  const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}` +
    (sameDay ? '' : ` on ${t.getDate()} ${t.toLocaleDateString('en-GB', { month: 'short' })}`);
  const lat = fix.lat.toFixed(5);
  const lon = fix.lon.toFixed(5);
  const body = [
    `My location (Spoorsny): ${lat}, ${lon} (±${Math.round(fix.accuracy)} m) at ${hhmm}.`,
    toDMS(fix.lat, fix.lon) + '.',
    near ? `Near ${near.replace(/ \(.*\)$/, '')}.` : '',
    `https://maps.google.com/?q=${lat},${lon}`
  ].filter(Boolean).join(' ');
  return `sms:?body=${encodeURIComponent(body)}`;
}

/** Whether the emergency sheet is up: the menu opens it, the sheet closes it. */
export const emergencyOpen = writable(false);

/** How old a position is, in words. */
export function ageOf(ms: number): string {
  if (ms < 60_000) return 'just now';
  const min = Math.round(ms / 60_000);
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 36) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

/** A recorded point older than this is not offered as where the hiker is. */
export const RECORDED_MAX_MS = 2 * 3600_000;

/** The position the sheet may show: the live fix, else a recorded point under two hours old. */
export function bestSheetFix(live: Fix | null, recorded: Fix | null, now: number): { fix: Fix; recorded: boolean } | null {
  if (live) return { fix: live, recorded: false };
  if (recorded && now - recorded.at <= RECORDED_MAX_MS) return { fix: recorded, recorded: true };
  return null;
}
