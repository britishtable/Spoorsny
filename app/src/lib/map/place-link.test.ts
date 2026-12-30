import { describe, it, expect } from 'vitest';
import { placeFromUrl } from './place-request';

const at = (query: string) => placeFromUrl(new URL(`https://spoorsny.app/${query}`));

describe('a place asked for by the address', () => {
  it('is a name, a kind and a position, in the region the position falls in', () => {
    expect(at('?place=Thomas%20Hut&kind=hut&at=-33.54942,19.40529')).toEqual({ name: 'Thomas Hut', kind: 'hut', lon: 19.40529, lat: -33.54942, regionId: 'hex-river' });
    expect(at('?place=Johalvin+Cave&kind=cave&at=-34.11195,18.43077')?.regionId).toBe('cape-town');
  });
  it('takes a kind it does not know the shape of as a plain place', () => {
    expect(at('?place=A&at=-34.1,18.43')?.kind).toBe('place');
    expect(at('?place=A&kind=<b>&at=-34.1,18.43')?.kind).toBe('place');
  });
  it('is nothing without a name, without a position, or outside every region', () => {
    expect(at('')).toBeNull();
    expect(at('?area=table-mountain')).toBeNull();
    expect(at('?at=-34.1,18.43')).toBeNull();
    expect(at('?place=A')).toBeNull();
    expect(at('?place=A&at=51.5,-0.12')).toBeNull();
    expect(at(`?place=${'a'.repeat(81)}&at=-34.1,18.43`)).toBeNull();
    for (const bad of ['-34.1', '-34.1,18.43,9', 'x,y', '-34.1;18.43', '1e2,18.43', ' -34.1,18.43']) expect(at(`?place=A&at=${encodeURIComponent(bad)}`)).toBeNull();
  });
});
