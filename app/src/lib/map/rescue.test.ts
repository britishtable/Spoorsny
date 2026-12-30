import { describe, expect, it } from 'vitest';
import { RESCUE, NATIONAL, rescueFor, rescueAt } from './rescue';
import { REGIONS } from './region';

const numbers = (id: string) => rescueFor(id).flatMap((s) => s.lines.map((l) => l.number));

describe('rescueFor', () => {
  // Review Focus 4: a region with no set of its own fails here, rather than the sheet quietly
  // showing another province's numbers.
  it.each(REGIONS.map((r) => r.id))('%s has its own rescue set, every line sourced and dated', (id) => {
    expect(RESCUE[id], `no rescue numbers for region ${id}`).toBeDefined();
    const sets = rescueFor(id);
    expect(sets.length).toBeGreaterThan(0);
    for (const s of sets) {
      expect(s.lines.length, `${id} ${s.country}`).toBeGreaterThan(0);
      expect(s.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(s.countryName.length).toBeGreaterThan(0);
      for (const l of s.lines) {
        expect(l.source.title.length, `${id} ${l.number}`).toBeGreaterThan(0);
        expect(l.source.url, `${id} ${l.number}`).toMatch(/^https:\/\//);
      }
      // The sheet keys each line by its number.
      expect(new Set(s.lines.map((l) => l.number)).size, `${id} ${s.country}`).toBe(s.lines.length);
    }
  });

  it('throws for a region it does not know', () => {
    expect(() => rescueFor('nowhere')).toThrow('no rescue numbers for region nowhere');
  });

  it('the Western Cape regions call Wilderness Search and Rescue first, and say it is free', () => {
    for (const id of ['cape-town', 'hex-river', 'cape-winelands', 'cederberg', 'overberg', 'garden-route', 'little-karoo', 'west-coast', 'groot-winterhoek']) {
      const [wc] = rescueFor(id);
      expect(wc.lines[0].number, id).toBe('021 937 0300');
      expect(wc.lines.map((l) => l.number), id).toContain('112');
      expect(wc.note, id).toMatch(/free/);
    }
  });

  it('the West Coast adds the NSRI for the sea', () => {
    expect(numbers('west-coast')).toContain('087 094 9774');
  });

  it('a region outside the Western Cape never shows the Western Cape number or note', () => {
    for (const id of ['magaliesberg', 'mpumalanga-escarpment', 'amathole', 'drakensberg-north', 'drakensberg-south', 'golden-gate', 'durban', 'nelson-mandela-bay', 'magoebaskloof', 'kzn-midlands', 'kzn-south-coast', 'wild-coast', 'pondoland', 'baviaanskloof', 'soutpansberg']) {
      expect(numbers(id), id).not.toContain('021 937 0300');
      for (const s of rescueFor(id)) expect(s.note ?? '', id).not.toMatch(/Western Cape/);
    }
  });

  it('the Drakensberg shows both countries, South Africa first, each under its name', () => {
    for (const id of ['drakensberg-north', 'drakensberg-south']) {
      const sets = rescueFor(id);
      expect(sets.map((s) => s.country), id).toEqual(['ZA', 'LS']);
      expect(sets.map((s) => s.countryName), id).toEqual(['South Africa', 'Lesotho']);
      expect(sets[0].lines.map((l) => l.number), id).toContain('072 139 4091');
      expect(sets[1].lines.map((l) => l.number), id).toContain('+266 2232 2099');
    }
  });

  it('Golden Gate gives the Free State lines and the park reception, with Lesotho below for the ground south of the Caledon', () => {
    const sets = rescueFor('golden-gate');
    expect(sets.map((s) => s.countryName)).toEqual(['South Africa', 'Lesotho']);
    const za = sets[0].lines.map((l) => l.number);
    expect(za.slice(0, 2)).toEqual(['074 125 1385', '074 163 3952']);
    expect(za).toContain('051 407 6000');
    expect(za).toContain('058 255 1000');
    // The KZN toll-free line stays out here too: two MCSA lists disagree on it.
    expect(za).not.toContain('0800 205 334');
    expect(sets[1].lines.map((l) => l.number)).toContain('+266 2232 2099');
  });

  it("Durban gives the municipality's emergency line first, the province's mountain rescue cell, and sea rescue for the beachfront", () => {
    const sets = rescueFor('durban');
    expect(sets.map((s) => s.countryName)).toEqual(['South Africa']);
    const za = sets[0].lines.map((l) => l.number);
    expect(za[0]).toBe('031 361 0000');
    expect(za).toContain('072 139 4091');
    expect(za).toContain('087 094 9774');
    // Krantzkloof's own number is marked as the reserve's only.
    expect(sets[0].lines.find((l) => l.number === '031 941 4070')?.name).toMatch(/the reserve only/);
    expect(za).not.toContain('021 937 0300');
    expect(za).not.toContain('0800 205 334');
  });

  it('Nelson Mandela Bay gives the Eastern Cape mountain rescue lines first, then the NSRI for the sea, in one country', () => {
    const sets = rescueFor('nelson-mandela-bay');
    expect(sets.map((s) => s.countryName)).toEqual(['South Africa']);
    const za = sets[0].lines.map((l) => l.number);
    expect(za.slice(0, 2)).toEqual(['041 585 1555', '073 755 2250']);
    expect(za).toContain('087 094 9774');
    expect(za).toContain('10111');
    expect(za).toContain('10177');
    expect(za).toContain('112');
    // A reserve manager's cell phone is a person, not a service: none is listed.
    expect(za.every((n) => !/^08[23] /.test(n))).toBe(true);
  });

  it('Magoebaskloof gives the Gauteng mountain rescue lines first, which cover Limpopo, and the national lines, in one country', () => {
    const sets = rescueFor('magoebaskloof');
    expect(sets.map((s) => s.countryName)).toEqual(['South Africa']);
    const za = sets[0].lines.map((l) => l.number);
    expect(za).toEqual(['074 125 1385', '074 163 3952', '10111', '10177', '112']);
    // The club section's home page prints the first line with one digit different; its rescue page,
    // its contact page and the MCSA's own list agree on 1385.
    expect(za).not.toContain('074 125 3385');
    expect(sets[0].note).toMatch(/Limpopo/);
  });

  it("the KZN Midlands give the province's mountain rescue cell first, then Pietermaritzburg's fire and rescue and Howick's control room", () => {
    const sets = rescueFor('kzn-midlands');
    expect(sets.map((s) => s.countryName)).toEqual(['South Africa']);
    const za = sets[0].lines.map((l) => l.number);
    expect(za.slice(0, 4)).toEqual(['072 139 4091', '033 845 5911', '080 003 3911', '033 239 9276']);
    for (const n of ['10111', '10177', '112']) expect(za).toContain(n);
    // Inland: no sea rescue. And never Durban's line, or the KZN toll-free line two MCSA lists disagree on.
    for (const n of ['087 094 9774', '031 361 0000', '0800 205 334', '021 937 0300']) expect(za).not.toContain(n);
  });

  it("the KZN South Coast gives the province's mountain rescue cell first, then the national lines and sea rescue, and says how far Durban's line reaches", () => {
    const sets = rescueFor('kzn-south-coast');
    expect(sets.map((s) => s.countryName)).toEqual(['South Africa']);
    const za = sets[0].lines.map((l) => l.number);
    expect(za).toEqual(['072 139 4091', '10111', '10177', '112', '087 094 9774', '031 361 0000']);
    expect(sets[0].lines.at(-1)?.name).toMatch(/only/);
    // The KZN toll-free line two lists disagree on, and disaster centres whose page gives no hours.
    for (const n of ['0800 205 334', '039 682 2414', '039 974 1130', '021 937 0300']) expect(za).not.toContain(n);
  });

  it('the Wild Coast and Pondoland give both mountain rescue teams that cover them, the Eastern Cape first, then the NSRI for the sea', () => {
    for (const id of ['wild-coast', 'pondoland']) {
      const sets = rescueFor(id);
      expect(sets.map((s) => s.countryName), id).toEqual(['South Africa']);
      const za = sets[0].lines.map((l) => l.number);
      expect(za, id).toEqual(['041 585 1555', '073 755 2250', '072 139 4091', '087 094 9774', '10177', '10111', '112']);
      expect(sets[0].note, id).toMatch(/KwaZulu-Natal/);
    }
  });

  it('Baviaanskloof gives the Eastern Province mountain rescue lines first, and says there is no cell phone reception to call from', () => {
    const sets = rescueFor('baviaanskloof');
    expect(sets.map((s) => s.countryName)).toEqual(['South Africa']);
    const za = sets[0].lines.map((l) => l.number);
    expect(za).toEqual(['041 585 1555', '073 755 2250', '10177', '10111', '112']);
    // Inland: no sea rescue. The reserve's office is on its card: it is not an emergency line.
    for (const n of ['087 094 9774', '087 286 6494', '079 496 7978']) expect(za).not.toContain(n);
    expect(sets[0].note).toMatch(/no cell phone reception/);
  });

  it('the Soutpansberg gives the Gauteng mountain rescue lines first, which cover Limpopo, and the national lines', () => {
    const sets = rescueFor('soutpansberg');
    expect(sets.map((s) => s.countryName)).toEqual(['South Africa']);
    // The team's convenor is a person's own cell phone in the club's list: not shown.
    expect(sets[0].lines.map((l) => l.number)).toEqual(['074 125 1385', '074 163 3952', '10111', '10177', '112']);
    expect(sets[0].note).toMatch(/Limpopo/);
  });

  it('leaves out a number the research marked as in conflict', () => {
    // The KZN toll-free line: two MCSA lists disagree on it.
    expect(numbers('drakensberg-north')).not.toContain('0800 205 334');
    expect(numbers('drakensberg-south')).not.toContain('0800 205 334');
    expect(numbers('drakensberg-north')).not.toContain('0800 005 133');
    // Eden's fire and rescue: the Western Cape and CapeNature give different numbers.
    expect(numbers('garden-route')).not.toContain('044 805 5071');
  });

  it('every region outside the Western Cape has a mountain or rescue line, not only the police', () => {
    expect(numbers('magaliesberg')).toContain('074 125 1385');
    expect(numbers('mpumalanga-escarpment')).toContain('074 125 1385');
    expect(numbers('amathole')).toContain('041 585 1555');
  });
});

describe('rescueAt', () => {
  it("outside every region, or for an id the app does not know, gives the national lines", () => {
    expect(rescueAt(null)).toEqual([NATIONAL]);
    expect(rescueAt('somewhere-new')).toEqual([NATIONAL]);
    expect(NATIONAL.lines.map((l) => l.number)).toContain('112');
    expect(NATIONAL.lines.map((l) => l.number)).not.toContain('021 937 0300');
  });
  it("a region's own sets otherwise", () => {
    expect(rescueAt('amathole')).toBe(RESCUE.amathole);
  });
});
