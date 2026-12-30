/** South Africa's clock: two hours ahead of UTC, all year. */
const SAST_MS = 2 * 3_600_000;
const DAY_MS = 86_400_000;
/** The last midnight in South Africa, whatever zone the phone is set to. */
export const lastMidnight = (at: number): number => Math.floor((at + SAST_MS) / DAY_MS) * DAY_MS - SAST_MS;

/**
 * Sunset, computed offline: the NOAA solar calculator's equations (fractional year, equation of
 * time, declination, hour angle at the standard -0.833° altitude). Good to a minute or two.
 */
export const sunset = (date: Date, lat: number, lon: number): Date | null => sunAt(date, lat, lon, 1);
/** The same day's sunrise. */
export const sunrise = (date: Date, lat: number, lon: number): Date | null => sunAt(date, lat, lon, -1);

function sunAt(date: Date, lat: number, lon: number, side: 1 | -1): Date | null {
  const rad = Math.PI / 180;
  // South Africa's calendar day. The phone's own can be another, where it is set to another zone, and the
  // UTC date is still yesterday's until 02:00: that would give last night's sunset.
  const here = new Date(date.getTime() + SAST_MS);
  const y = here.getUTCFullYear(), mo = here.getUTCMonth(), d = here.getUTCDate();
  const start = Date.UTC(y, 0, 1);
  const dayOfYear = Math.floor((Date.UTC(y, mo, d) - start) / 86_400_000) + 1;
  const g = ((2 * Math.PI) / 365) * (dayOfYear - 1);
  const eqTime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g)
    + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const cosH = Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(decl)) - Math.tan(lat * rad) * Math.tan(decl);
  if (cosH < -1 || cosH > 1) return null; // polar day or night
  const ha = Math.acos(cosH) / rad;
  const minutesUtc = 720 - 4 * (lon - side * ha) - eqTime;
  return new Date(Date.UTC(y, mo, d) + minutesUtc * 60_000);
}

export function hhmm(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
