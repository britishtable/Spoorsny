/**
 * Who to call, per area: the emergency sheet reads the lines for where the hiker is, so a region
 * outside the Western Cape never shows the Western Cape's rescue number.
 *
 * An area is a country, or a province within one. The shape has room for Lesotho (country 'LS')
 * for when its regions come: give it an area here and map its regions to it. Every number is
 * sourced and dated; one that has not been checked against its source does not go in.
 */
export interface RescueLine { name: string; number: string }
export interface RescueArea {
  id: string;
  country: 'ZA' | 'LS';
  /** The province, for an area narrower than its country. */
  province?: string;
  lines: RescueLine[];
  /** One short line under the numbers, e.g. that rescue is free. */
  note?: string;
  /** Where the numbers were checked, and when (YYYY-MM-DD). */
  source: string;
  checked: string;
}

const CELL_112: RescueLine = { name: 'Emergency, from any cell phone', number: '112' };

export const RESCUE_AREAS: Record<string, RescueArea> = {
  // Checked 2026-12-06 against the Western Cape Government's "Know who you can call in an
  // emergency" page: Wilderness Search and Rescue, and 112 from any cell phone.
  'za-wc': {
    id: 'za-wc', country: 'ZA', province: 'Western Cape',
    lines: [{ name: 'Wilderness Search and Rescue (Western Cape)', number: '021 937 0300' }, CELL_112],
    note: 'Wilderness rescue in the Western Cape is free.',
    source: 'Western Cape Government, "Know who you can call in an emergency"',
    checked: '2026-12-06'
  },
  // Anywhere in South Africa without a province of its own here yet: 112 from a cell phone works
  // country-wide. The province's mountain rescue line (and, once checked against its source, the
  // national ambulance line) goes in, sourced, before that province's regions ship.
  za: {
    id: 'za', country: 'ZA',
    lines: [CELL_112],
    source: 'Western Cape Government, "Know who you can call in an emergency" (112 from any cell phone)',
    checked: '2026-12-06'
  }
};

/** Each region's area. A region missing here gets its country's national lines. */
const REGION_AREA: Record<string, string> = {
  'cape-town': 'za-wc',
  'hex-river': 'za-wc',
  'cape-winelands': 'za-wc',
  cederberg: 'za-wc',
  overberg: 'za-wc'
};

export function rescueFor(regionId: string | null | undefined): RescueArea {
  return RESCUE_AREAS[REGION_AREA[regionId ?? ''] ?? 'za'];
}

/**
 * How to turn the sheet's true bearings into compass ones, from the region's declination
 * (east positive: true = magnetic + declination).
 */
export function declinationWords(declination: number): string {
  const d = Math.round(Math.abs(declination));
  if (d === 0) return 'Compass and true bearings agree here to within a degree.';
  return declination < 0
    ? `On a compass, add about ${d}° (declination here is about ${d}° west).`
    : `On a compass, subtract about ${d}° (declination here is about ${d}° east).`;
}
