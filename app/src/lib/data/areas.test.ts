import { describe, it, expect } from 'vitest';
import { humanizeArea } from './areas';

describe('humanizeArea', () => {
  it('turns a slug segment into a label', () => {
    expect(humanizeArea('atlantic-west')).toBe('Atlantic West');
  });
  it('keeps KZN in capitals', () => {
    expect(humanizeArea('kzn-midlands')).toBe('KZN Midlands');
  });
  it("reads the guide's double dash as the break between two names, not as an extra space", () => {
    expect(humanizeArea('du-toits-kloof--klein-drakenstein')).toBe('Du Toits Kloof – Klein Drakenstein');
  });
});
