/**
 * What is past the edge of a region's heights, told carefully: is it open sea, and if it is not,
 * how high could the ground be? Used only to decide whether a skyline can be trusted, so every
 * figure leans one way: too much land, and too high. A mistake that way only loses a view.
 */

// Southern Africa's coast from the Namib to Mozambique, drawn by hand a few kilometres out to
// sea, so that bays, capes and near islands (Robben, Dassen, St Croix) all count as land.
const COAST: [number, number][] = [
  [11.0, -17.0], [13.6, -23.0], [14.6, -26.5], [16.0, -28.9], [17.0, -30.6], [17.9, -31.8], [17.95, -32.3], [17.7, -32.65],
  [17.7, -33.0], [17.95, -33.5], [18.15, -33.85], [18.24, -34.05], [18.24, -34.2], [18.4, -34.42],
  [18.75, -34.46], [18.95, -34.5], [19.2, -34.72], [19.55, -34.88], [20.0, -34.92], [20.4, -34.6], [20.9, -34.52], [21.5, -34.46],
  [22.2, -34.27], [23.0, -34.18], [23.45, -34.2], [24.2, -34.16], [24.85, -34.28], [25.2, -34.1], [25.75, -34.12], [26.4, -33.95],
  [27.0, -33.65], [27.6, -33.35], [28.05, -33.1], [28.5, -32.73], [29.2, -32.1], [29.7, -31.66], [30.35, -31.06], [30.9, -30.3],
  [31.17, -29.85], [31.8, -29.1], [32.5, -28.6], [32.7, -27.9], [33.1, -26.8], [33.2, -25.0], [35.8, -24.0], [36.0, -17.0]
];
const AWAY = { west: 5, east: 60, south: -60 };

export function isOpenSea(lon: number, lat: number): boolean {
  if (lat > -17 || lon < AWAY.west || lon > AWAY.east || lat < AWAY.south) return false;
  let inside = false;
  for (let i = 0, j = COAST.length - 1; i < COAST.length; j = i++) {
    const [x1, y1] = COAST[i], [x2, y2] = COAST[j];
    if (y1 > lat !== y2 > lat && lon < ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1) inside = !inside;
  }
  return !inside;
}

/** No ground in the country round here is higher than this. */
export function landCeiling(lon: number, lat: number): number {
  if (lon < 24 && lat < -31.5) return 2350; // Seweweekspoortpiek, 2325
  if (lat > -26.8) return 2400; // Die Berg, 2331
  return 3500; // Thabana Ntlenyana, 3482
}
