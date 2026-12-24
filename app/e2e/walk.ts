import { expect, type BrowserContext, type Page } from '@playwright/test';

/** Stepping a phone's position along a route's own line, for the specs that walk a hike. */

export type LonLat = [number, number];

export const metres = (a: LonLat, b: LonLat) => Math.hypot((a[0] - b[0]) * 92_300, (a[1] - b[1]) * 111_320);

/** The route's main line, as the build serves it. */
export async function routeLine(page: Page, routeId: string): Promise<LonLat[]> {
  await page.goto('');
  return page.evaluate(async (id) => {
    const lines = (await (await fetch('data/route-lines.geojson')).json()) as {
      features: { properties: { routeId: string; role: string }; geometry: { coordinates: number[][] } }[];
    };
    const main = lines.features.find((f) => f.properties.routeId === id && f.properties.role === 'main')!;
    return main.geometry.coordinates.map((c): [number, number] => [c[0], c[1]]);
  }, routeId);
}

export const lengthOf = (line: LonLat[]) => line.slice(1).reduce((sum, p, i) => sum + metres(line[i], p), 0);

/** The point `m` metres along the line. */
export function pointAt(line: LonLat[], m: number): LonLat {
  let left = Math.max(0, m);
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const d = metres(a, b);
    if (left <= d && d > 0) return [a[0] + ((b[0] - a[0]) * left) / d, a[1] + ((b[1] - a[1]) * left) / d];
    left -= d;
  }
  return line[line.length - 1];
}

export const at = (p: LonLat) => ({ longitude: p[0], latitude: p[1], accuracy: 8 });

/** Moves the phone to `m` metres along the line and waits until the hike has taken that fix. */
export async function walkTo(context: BrowserContext, page: Page, line: LonLat[], m: number, timeout = 15_000) {
  await context.setGeolocation(at(pointAt(line, m)));
  const alongM = () =>
    page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('ks-hike-session') ?? 'null') as {
        progress: { alongM: number | null } | null;
      } | null;
      return s?.progress?.alongM ?? -1e9;
    });
  await expect.poll(async () => Math.abs((await alongM()) - m), { timeout }).toBeLessThan(25);
}
