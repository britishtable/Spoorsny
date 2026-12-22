import { describe, expect, it } from 'vitest';
import { RESCUE_AREAS, rescueFor, declinationWords } from './rescue';
import { REGIONS } from './region';

describe('rescueFor', () => {
  it('every shipped region has its own rescue lines, never a missing one', () => {
    for (const r of REGIONS) {
      const area = rescueFor(r.id);
      expect(area.lines.length, r.id).toBeGreaterThan(0);
      expect(area.lines.some((l) => l.number === '112'), r.id).toBe(true);
    }
  });

  it('the Western Cape regions call Wilderness Search and Rescue first, and say it is free', () => {
    for (const id of ['cape-town', 'hex-river', 'cape-winelands', 'cederberg', 'overberg']) {
      const area = rescueFor(id);
      expect(area.id).toBe('za-wc');
      expect(area.lines[0].number).toBe('021 937 0300');
      expect(area.note).toMatch(/free/);
    }
  });

  it('a region with no area of its own falls back to the national lines, not the Western Cape', () => {
    const area = rescueFor('somewhere-new');
    expect(area.id).toBe('za');
    expect(area.lines.map((l) => l.number)).not.toContain('021 937 0300');
    expect(area.lines.map((l) => l.number)).toContain('112');
  });

  it('every area says its country, where its numbers come from, and when they were checked', () => {
    for (const a of Object.values(RESCUE_AREAS)) {
      expect(['ZA', 'LS']).toContain(a.country);
      expect(a.source.length).toBeGreaterThan(0);
      expect(a.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});

describe('declinationWords', () => {
  it('west declination says add, east says subtract, rounded to the degree', () => {
    expect(declinationWords(-25.2)).toBe('On a compass, add about 25° (declination here is about 25° west).');
    expect(declinationWords(3.4)).toBe('On a compass, subtract about 3° (declination here is about 3° east).');
  });
  it('under half a degree needs no correction', () => {
    expect(declinationWords(0.2)).toBe('Compass and true bearings agree here to within a degree.');
  });
});
