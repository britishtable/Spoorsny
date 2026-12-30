/**
 * What can and cannot be seen from places people know. Checked against the real heights before
 * any view of the region is written.
 */
import type { GridGround } from './ground';
import { topNear } from './ground';
import { clearLine, sight, EYE } from './sight';
import type { Named } from './sampleland';

export const TRUTHS: Record<string, [from: string, to: string, seen: boolean, why: string][]> = {
  'cape-town': [
    ['Signal Hill', "Lion's Head", true, 'the two are the ends of one ridge'],
    ["Lion's Head", 'Signal Hill', true, 'it looks down the ridge at it'],
    ['Signal Hill', "Devil's Peak", true, 'only the city bowl lies between'],
    ["Lion's Head", "Devil's Peak", true, 'the line passes in front of Table Mountain, over the city bowl'],
    ["Chapman's Peak", 'The Sentinel', true, 'only Hout Bay lies between'],
    ['Signal Hill', 'Muizenberg Peak', false, 'Table Mountain stands between'],
    ['Signal Hill', 'Fernwood Peak', false, "it is lower than the table's front edge and behind it"],
    ['Signal Hill', 'Swartkop', false, 'Table Mountain stands between'],
    ['Signal Hill', 'Paulsberg', false, 'Table Mountain stands between']
  ]
};
export function checkTruths(region: string, g: GridGround, names: Named[]): string[] {
  const wrong: string[] = [];
  for (const [a, b, seen, why] of TRUTHS[region] ?? []) {
    const at = (name: string) => { const n = names.find((q) => q.kind === 'peak' && q.name === name); return n && topNear(g, [n.lon, n.lat], 120); };
    const p = at(a), q = at(b);
    if (!p || !q) { wrong.push(`${a} or ${b} is not in the names`); continue; }
    const eye = { lon: p.lon, lat: p.lat, h: p.h + EYE };
    for (const got of [sight(g, eye, [q.lon, q.lat], q.h).seen, clearLine(g, eye, [q.lon, q.lat], q.h)])
      if (got !== seen) wrong.push(`${b} should ${seen ? '' : 'not '}be seen from ${a} (${why})`);
  }
  return wrong;
}
