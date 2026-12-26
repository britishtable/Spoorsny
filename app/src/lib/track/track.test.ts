import { describe, expect, it } from 'vitest';
import { acceptFix, trackDistanceM, trackSegments, trackSummary, toGpx, type TrackPoint } from './track';

const p = (lon: number, lat: number, at: number, accuracy = 5): TrackPoint => ({ lon, lat, at, accuracy });
// 0.00018 deg of latitude is ~20 m.
const A = p(19.32, -33.48, 0);

describe('acceptFix', () => {
  it('keeps the first good fix', () => {
    expect(acceptFix([], A)).toBe(true);
  });
  it('drops a fix worse than 30 m', () => {
    expect(acceptFix([], p(19.32, -33.48, 0, 45))).toBe(false);
  });
  it('drops a fix less than 15 m from the last point', () => {
    expect(acceptFix([A], p(19.32, -33.48009, 1000))).toBe(false);
  });
  it('takes a longer step when asked (battery saver)', () => {
    expect(acceptFix([A], p(19.32, -33.48018, 1000), 40)).toBe(false);
    expect(acceptFix([A], p(19.32, -33.48037, 1000), 40)).toBe(true);
  });
  it('keeps a fix 15 m or more on', () => {
    expect(acceptFix([A], p(19.32, -33.48018, 1000))).toBe(true);
  });
  it('drops a fix older than the last point (a late batch delivered twice)', () => {
    expect(acceptFix([p(19.32, -33.48, 5000)], p(19.32, -33.4802, 4000))).toBe(false);
  });
});

describe('trackDistanceM and trackSummary', () => {
  const t = [A, p(19.32, -33.48018, 60_000), p(19.32, -33.48036, 11_400_000)];
  it('measures the walked line', () => {
    expect(trackDistanceM(t)).toBeGreaterThan(38);
    expect(trackDistanceM(t)).toBeLessThan(42);
  });
  it('says distance and time recorded', () => {
    expect(trackSummary(t)).toBe('40 m · 3 h 10');
    expect(trackSummary([])).toBe('0 m · 0 min');
    expect(trackSummary([A, p(19.32, -33.48018, 25 * 60_000)])).toBe('20 m · 25 min');
  });
});

describe('a track with a pause in it', () => {
  // 20 m in a minute, a pause of an hour while the hiker went 1 km on, then 20 m in two minutes.
  const paused: TrackPoint[] = [
    A, p(19.32, -33.48018, 60_000),
    { ...p(19.32, -33.489, 3_660_000), resumed: true }, p(19.32, -33.48918, 3_780_000)
  ];
  it('is a segment for each stretch recorded', () => {
    expect(trackSegments(paused).map((s) => s.length)).toEqual([2, 2]);
    expect(trackSegments([A])).toEqual([[A]]);
    expect(trackSegments([])).toEqual([]);
  });
  it('measures neither the ground nor the time of the pause', () => {
    expect(trackDistanceM(paused)).toBeCloseTo(40, 0);
    expect(trackSummary(paused)).toBe('40 m · 3 min');
  });
  it('is written to a GPX as a track segment for each stretch, with every point', () => {
    const gpx = toGpx(paused, 'T');
    expect(gpx.match(/<trkseg>/g)).toHaveLength(2);
    expect(gpx.match(/<\/trkseg>/g)).toHaveLength(2);
    expect(gpx.match(/<trkpt /g)).toHaveLength(4);
    const [, first, second] = gpx.split('<trkseg>');
    expect(first).toContain('lat="-33.48018"');
    expect(second).toContain('lat="-33.489"');
  });
});

describe('toGpx', () => {
  it('writes a GPX 1.1 track with times', () => {
    const gpx = toGpx([p(19.32, -33.48, Date.UTC(2026, 11, 9, 6, 0))], 'Hex <trip>');
    expect(gpx).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>/);
    expect(gpx).toContain('<gpx version="1.1" creator="Spoorsny"');
    expect(gpx).toContain('<name>Hex &lt;trip&gt;</name>');
    expect(gpx).toContain('<trkpt lat="-33.48" lon="19.32"><time>2026-12-09T06:00:00.000Z</time></trkpt>');
  });

  it('adds marked spots as waypoints with their notes', () => {
    const gpx = toGpx([p(19.32, -33.48, 0)], 'T', [{ id: 1, lon: 19.38, lat: -33.49, at: Date.UTC(2026, 11, 9), note: 'water & pools' }]);
    expect(gpx).toContain('<wpt lat="-33.49" lon="19.38"><time>2026-12-09T00:00:00.000Z</time><name>water &amp; pools</name></wpt>');
    expect(gpx.indexOf('<wpt')).toBeLessThan(gpx.indexOf('<trk>'));
  });

  it('writes heights when the GPS gave them', () => {
    const gpx = toGpx([{ lon: 19.32, lat: -33.48, at: Date.UTC(2026, 11, 9), accuracy: 5, alt: 1760.4 }], 'T');
    expect(gpx).toContain('<trkpt lat="-33.48" lon="19.32"><ele>1760</ele><time>');
  });
});

// The Android recorder judges fixes with the same rule, in Java (TrackFilter.java), and its
// test reads these same cases: the two cannot drift apart.
import cases from './accept-cases.json';
describe('acceptFix, the cases shared with the Android recorder', () => {
  it.each(cases as { name: string; stepM: number; last: TrackPoint | null; fix: TrackPoint; accept: boolean }[])(
    '$name',
    ({ stepM, last, fix, accept }) => {
      expect(acceptFix(last ? [last] : [], fix, stepM)).toBe(accept);
    }
  );
});
