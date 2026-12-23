import { describe, expect, it } from 'vitest';
import { toDMS, nearest, smsHref, declinationText, ageOf, bestSheetFix } from './emergency';

describe('toDMS', () => {
  it('writes a position as degrees, minutes and seconds with hemispheres', () => {
    expect(toDMS(-33.49599, 19.38486)).toBe('33°29\'45.6"S 19°23\'05.5"E');
  });
});

describe('nearest', () => {
  const places = [
    { name: 'Perry Refuge', lon: 19.38486, lat: -33.49599 },
    { name: 'Hoare Hut', lon: 19.32052, lat: -33.48213 }
  ];
  it('finds the closest place with its distance and bearing', () => {
    const n = nearest(places, { lon: 19.39, lat: -33.49 })!;
    expect(n.name).toBe('Perry Refuge');
    expect(n.distance).toMatch(/^8[12]\d m$/);
    expect(n.bearing).toMatch(/° true S/);
  });
  it('is null with nothing to choose from', () => {
    expect(nearest([], { lon: 0, lat: 0 })).toBeNull();
  });
});

describe('smsHref', () => {
  it('opens the messaging app with the position, its accuracy and time, the nearest shelter and a map link', () => {
    const href = smsHref({ lon: 19.38486, lat: -33.49599, accuracy: 8, at: Date.UTC(2026, 11, 10, 12, 5) }, 'Perry Refuge (0 m)');
    expect(href.startsWith('sms:?body=')).toBe(true);
    const body = decodeURIComponent(href.slice('sms:?body='.length));
    expect(body).toContain('-33.49599, 19.38486');
    expect(body).toContain('±8 m');
    expect(body).toContain('Near Perry Refuge');
    expect(body).toContain('https://maps.google.com/?q=-33.49599,19.38486');
  });
});

describe('declinationText', () => {
  it('west declination says add, east says subtract, rounded to the degree', () => {
    expect(declinationText(-25)).toBe('On a compass, add about 25° (declination here is about 25° west).');
    expect(declinationText(-25.2)).toBe('On a compass, add about 25° (declination here is about 25° west).');
    expect(declinationText(3)).toBe('On a compass, subtract about 3° (declination here is about 3° east).');
  });
  it('under half a degree needs no correction', () => {
    expect(declinationText(0.2)).toBe('Compass and true bearings agree here to within a degree.');
  });
});

describe('review fixes', () => {
  it('never prints 60 seconds', () => {
    expect(toDMS(-33.4999999, 19.38486)).toBe(`33°30'00.0"S 19°23'05.5"E`);
  });
  it('puts the date in the SMS when the fix is not from today', () => {
    const fix = { lon: 19.38486, lat: -33.49599, accuracy: 8, at: new Date(2026, 11, 9, 18, 5).getTime() };
    const body = decodeURIComponent(smsHref(fix, null, new Date(2026, 11, 10, 7, 0).getTime()).slice('sms:?body='.length));
    expect(body).toContain('at 18:05 on 9 Dec');
  });
  it('gives an age in minutes, hours or days', () => {
    expect(ageOf(40_000)).toBe('just now');
    expect(ageOf(5 * 60_000)).toBe('5 min ago');
    expect(ageOf(3 * 3600_000)).toBe('3 h ago');
    expect(ageOf(50 * 3600_000)).toBe('2 days ago');
  });
  it('uses the live fix, else a recorded point under two hours old, labelled as such, else nothing', () => {
    const now = 10 * 3600_000;
    const live = { lon: 1, lat: 2, accuracy: 5, at: now - 1000 };
    const rec = (ageMs: number) => ({ lon: 3, lat: 4, accuracy: 9, at: now - ageMs });
    expect(bestSheetFix(live, rec(60_000), now)).toEqual({ fix: live, recorded: false });
    expect(bestSheetFix(null, rec(3600_000), now)).toEqual({ fix: rec(3600_000), recorded: true });
    expect(bestSheetFix(null, rec(3 * 3600_000), now)).toBeNull();
  });
});
