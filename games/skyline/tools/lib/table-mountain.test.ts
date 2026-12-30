/** The geometry on real ground: Table Mountain's own heights (see tools/fixtures/table-mountain.ts). */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { tableMountain } from '../fixtures/table-mountain';
import { topNear } from './ground';
import { landCeiling } from './coast';
import { knownPeaks } from './pick';
import { clearLine, sight, EYE } from './sight';
import type { Named } from './sampleland';

const g = tableMountain(), data = new URL('../../../../data/', import.meta.url);
const names = JSON.parse(readFileSync(new URL('map-names-cape-town.json', data), 'utf8')).names as Named[];
const top = (name: string) => { const n = names.find((q) => q.kind === 'peak' && q.name === name)!, t = topNear(g, [n.lon, n.lat], 120)!; return { ...t, ele: n.ele }; };
const see = (from: string, to: string) => {
  const a = top(from), b = top(to), eye = { lon: a.lon, lat: a.lat, h: a.h + EYE };
  return [sight(g, eye, [b.lon, b.lat], b.h).seen, clearLine(g, eye, [b.lon, b.lat], b.h)];
};
const BEACON = "Table Mountain (Maclear's beacon)";

describe('the heights and the names agree', () => {
  it.each([["Devil's Peak"], [BEACON], ['Fernwood Peak'], ['Grootkop'], ['Judas Peak'], ['Reserve Peak'], ['Junction Peak']])('%s', (name) => {
    const t = top(name);
    expect(Math.abs(t.h - t.ele!)).toBeLessThan(45);
  });
});
describe('what is seen from what', () => {
  it("Maclear's Beacon and Devil's Peak see each other: nothing between them is as high", () => {
    const wants = [see(BEACON, "Devil's Peak"), see("Devil's Peak", BEACON)];
    // Both ways round, and by both methods, the answer must be the same.
    expect(new Set(wants.flat()).size).toBe(1);
  });
  it('the back table hides nothing of itself: Junction and Reserve Peaks see each other', () => expect(see('Junction Peak', 'Reserve Peak')).toEqual([true, true]));
  it("Judas Peak cannot be seen from Devil's Peak: the higher table is between them", () => expect(see("Devil's Peak", 'Judas Peak')).toEqual([false, false]));
  it('sight is the same both ways, and by both methods, for nearly every pair of peaks', () => {
    const list = knownPeaks(g, names, () => 0).filter((p) => p.fair);
    let pairs = 0, same = 0, methods = 0;
    for (const a of list) for (const b of list) if (a.name < b.name) {
      const ab = see(a.name, b.name), ba = see(b.name, a.name);
      // A line that runs off the known ground tells nothing.
      const eye = { lon: a.lon, lat: a.lat, h: a.h + EYE }; if (sight({ ...g, height: (x, y) => { const h = g.height(x, y); return h === h ? -9999 : h; } }, eye, [b.lon, b.lat], b.h).seen === false) continue;
      pairs++; if (ab[0] === ba[0]) same++; if (ab[0] === ab[1] && ba[0] === ba[1]) methods++;
    }
    expect(pairs).toBeGreaterThan(20);
    expect(methods / pairs).toBeGreaterThan(0.97);
    // Not all: standing on a flat top, the eye is at 1.7 m, and the summit it looks at is at 0.
    expect(same / pairs).toBeGreaterThan(0.85);
  });
});
describe('names', () => {
  it('leaves out names that could be a wrong answer', () => {
    const fair = new Map(knownPeaks(g, names, () => 0).map((p) => [p.name, p.fair]));
    expect(fair.get('Ascension Buttress') ?? false).toBe(false);
    expect(fair.get('Grootkop')).toBe(false); // Cape Town has two
    expect(fair.get("Devil's Peak")).toBe(true);
  });
  it('no listed peak in the country is higher than the ceiling for its part of it', () => {
    for (const f of readdirSync(data)) if (/^map-names-/.test(f)) for (const n of JSON.parse(readFileSync(new URL(f, data), 'utf8')).names as Named[])
      if (n.kind === 'peak' && n.ele) expect(n.ele, `${n.name} (${f})`).toBeLessThan(landCeiling(n.lon, n.lat));
  });
});
