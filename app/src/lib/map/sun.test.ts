import { describe, expect, it } from 'vitest';
import { sunrise, sunset, hhmm } from './sun';

describe('sunset', () => {
  it('is about 17:57 UTC (19:57 SAST) in Cape Town on the summer solstice', () => {
    const t = sunset(new Date(Date.UTC(2026, 11, 21, 10)), -33.92, 18.42)!;
    const min = t.getUTCHours() * 60 + t.getUTCMinutes();
    expect(Math.abs(min - (17 * 60 + 57))).toBeLessThanOrEqual(4);
  });
  it('comes earlier further east, at the Hex in December', () => {
    const ct = sunset(new Date(Date.UTC(2026, 11, 10, 10)), -33.92, 18.42)!;
    const hex = sunset(new Date(Date.UTC(2026, 11, 10, 10)), -33.47, 19.45)!;
    expect(ct.getTime() - hex.getTime()).toBeGreaterThan(3 * 60_000);
  });
  it('formats as a clock time', () => {
    expect(hhmm(new Date(2026, 11, 10, 7, 5))).toBe('07:05');
  });
  it("gives tonight's sunset just after midnight, not last night's", () => {
    const t = sunset(new Date(Date.UTC(2026, 11, 7, 22, 30)), -33.47, 19.4)!;
    expect(t.toISOString()).toMatch(/^2026-12-08T17:/);
  });
  it('is of the day in South Africa, whatever zone the phone is set to', () => {
    // From just after midnight to just before the next.
    for (const h of [-1.9, 0, 6, 12, 17, 21.9]) {
      const at = new Date(Date.UTC(2026, 11, 8) + h * 3_600_000);
      expect(sunset(at, -33.47, 19.4)!.toISOString()).toMatch(/^2026-12-08T17:/);
      expect(sunrise(at, -33.47, 19.4)!.toISOString()).toMatch(/^2026-12-08T03:/);
    }
  });
});
