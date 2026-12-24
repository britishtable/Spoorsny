import { describe, expect, it } from 'vitest';
import { areaLine, byArea, totalsLine } from './summary';

const row = (region: string, slug: string, name: string, kind = 'peak') => ({ id: `${region}/${slug}`, region, name, kind });
const index = [
  row('cape-town', 'devils-peak', "Devil's Peak"),
  row('cape-town', 'kings-blockhouse', "King's Blockhouse", 'history'),
  row('cape-town', 'woodstock-cave', 'Woodstock Cave', 'cave'),
  row('cederberg', 'wolfberg-arch', 'Wolfberg Arch', 'rock'),
  row('cederberg', 'maltese-cross', 'Maltese Cross', 'rock'),
  row('amathole', 'hogsback', 'Hogsback'),
  row('hex-river', 'thomas-hut', 'Thomas Hut', 'hut'),
];
const NAMES = { 'cape-town': 'Cape Town', cederberg: 'Cederberg', amathole: 'Amathole', 'hex-river': 'Hex River', 'west-coast': 'West Coast' };

describe('byArea', () => {
  it('counts each region, with ticked places first and then by name', () => {
    const out = byArea(index, new Set(['cape-town/woodstock-cave', 'cape-town/devils-peak', 'cederberg/wolfberg-arch']), NAMES);
    const cape = out.find((a) => a.region === 'cape-town')!;
    expect(cape).toMatchObject({ name: 'Cape Town', been: 2, of: 3 });
    expect(cape.landmarks).toEqual([
      { id: 'cape-town/devils-peak', name: "Devil's Peak", kind: 'peak', been: true },
      { id: 'cape-town/woodstock-cave', name: 'Woodstock Cave', kind: 'cave', been: true },
      { id: 'cape-town/kings-blockhouse', name: "King's Blockhouse", kind: 'history', been: false },
    ]);
    expect(areaLine(cape)).toBe('Cape Town: 2 of 3');
  });

  it('puts regions with a tick first, most ticked first, then the rest by name', () => {
    const out = byArea(index, new Set(['cederberg/wolfberg-arch', 'cape-town/woodstock-cave', 'cape-town/devils-peak']), NAMES);
    expect(out.map((a) => a.name)).toEqual(['Cape Town', 'Cederberg', 'Amathole', 'Hex River']);
    // The same number ticked: by name.
    expect(byArea(index, new Set(['hex-river/thomas-hut', 'amathole/hogsback']), NAMES).map((a) => a.name))
      .toEqual(['Amathole', 'Hex River', 'Cape Town', 'Cederberg']);
  });

  it('leaves out a region with no landmarks', () => {
    expect(byArea(index, new Set(), NAMES).map((a) => a.region)).not.toContain('west-coast');
    expect(byArea([], new Set(['cape-town/devils-peak']), NAMES)).toEqual([]);
  });

  it('ignores a ticked id that is not in the index: a trailhead, a retired place', () => {
    const out = byArea(index, new Set(['cape-town/kloof-nek-parking', 'cape-town/gone', 'amathole/hogsback']), NAMES);
    expect(out.reduce((n, a) => n + a.been, 0)).toBe(1);
    expect(out[0]).toMatchObject({ region: 'amathole', been: 1, of: 1 });
  });

  it('names a region it has no name for by its id', () => {
    expect(byArea([row('new-region', 'x', 'X')], new Set(), NAMES)[0].name).toBe('new-region');
  });
});

describe('totalsLine', () => {
  it('says the total and this year', () => {
    expect(totalsLine(23, 7)).toBe('23 places in all, 7 this year.');
    expect(totalsLine(1, 1)).toBe('1 place in all, 1 this year.');
    expect(totalsLine(4, 0)).toBe('4 places in all, none this year.');
  });
});
