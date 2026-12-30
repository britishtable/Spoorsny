import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GpxError, MAX_GPX_BYTES, parseGpx } from './gpx';

const gpx = (body: string) => `<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">${body}</gpx>`;
const refusal = (text: string, name = 'x.gpx') => {
  try {
    parseGpx(text, name);
  } catch (e) {
    expect(e).toBeInstanceOf(GpxError);
    return (e as Error).message;
  }
  throw new Error('was not refused');
};

describe('reading a GPX file', () => {
  it('reads a watch export: heights, times, and the track’s own name', () => {
    const [t, ...rest] = parseGpx(gpx(`<trk><name>Morning walk</name><trkseg>
      <trkpt lat="-33.95" lon="18.40"><ele>120.5</ele><time>2026-12-01T06:00:00Z</time></trkpt>
      <trkpt lat="-33.951" lon="18.401"><ele>131</ele><time>2026-12-01T06:01:00Z</time></trkpt>
    </trkseg></trk>`), 'activity_123.gpx');
    expect(rest).toEqual([]);
    expect(t.name).toBe('Morning walk');
    expect(t.segments).toEqual([[
      [18.4, -33.95, 120.5, Date.parse('2026-12-01T06:00:00Z')],
      [18.401, -33.951, 131, Date.parse('2026-12-01T06:01:00Z')]
    ]]);
    expect(t.marks).toEqual([]);
  });

  it('reads a planner’s route, with neither heights nor times, named from the file', () => {
    const [t] = parseGpx(gpx(`<rte><rtept lat="-33.9" lon="18.4"/><rtept lat="-33.91" lon="18.41"/></rte>`), 'My plan.GPX');
    expect(t.name).toBe('My plan');
    expect(t.segments).toEqual([[[18.4, -33.9, null, null], [18.41, -33.91, null, null]]]);
  });

  it('makes each track and route in a file its own track, and gives the waypoints to the first', () => {
    const out = parseGpx(gpx(`<wpt lat="-33.9" lon="18.4"><name>Hut</name></wpt><wpt lat="-33.8" lon="18.3"/>
      <trk><name>Day 1</name><trkseg><trkpt lat="1" lon="1"/><trkpt lat="1.1" lon="1"/></trkseg></trk>
      <trk><trkseg><trkpt lat="2" lon="2"/><trkpt lat="2.1" lon="2"/></trkseg></trk>
      <rte><name>Way out</name><rtept lat="3" lon="3"/><rtept lat="3.1" lon="3"/></rte>`), 'trip.gpx');
    expect(out.map((t) => t.name)).toEqual(['Day 1', 'trip 2', 'Way out']);
    expect(out[0].marks).toEqual([{ lon: 18.4, lat: -33.9, name: 'Hut' }, { lon: 18.3, lat: -33.8, name: 'Marked spot' }]);
    expect(out[1].marks).toEqual([]);
  });

  it('keeps a file’s segments apart, and drops a segment with fewer than two points', () => {
    const [t] = parseGpx(gpx(`<trk><trkseg><trkpt lat="1" lon="1"/><trkpt lat="1.1" lon="1"/></trkseg>
      <trkseg><trkpt lat="5" lon="5"/></trkseg>
      <trkseg><trkpt lat="2" lon="2"/><trkpt lat="2.1" lon="2"/></trkseg></trk>`), 'a.gpx');
    expect(t.segments).toHaveLength(2);
    expect(t.segments[1][0]).toEqual([2, 2, null, null]);
  });

  it('drops points with a missing or impossible position, and unreadable heights and times', () => {
    const [t] = parseGpx(gpx(`<trk><trkseg>
      <trkpt lat="1" lon="1"><ele>abc</ele><time>not a time</time></trkpt>
      <trkpt lat="91" lon="1"/><trkpt lon="1"/><trkpt lat="1" lon="181"/><trkpt lat="x" lon="1"/>
      <trkpt lat="1.1" lon="1"/></trkseg></trk>`), 'a.gpx');
    expect(t.segments).toEqual([[[1, 1, null, null], [1, 1.1, null, null]]]);
  });

  it('reads a file with no namespace, and one with GPX 1.0’s', () => {
    expect(parseGpx(`<gpx><trk><trkseg><trkpt lat="1" lon="1"/><trkpt lat="1.1" lon="1"/></trkseg></trk></gpx>`, 'a.gpx')).toHaveLength(1);
    expect(parseGpx(`<gpx xmlns="http://www.topografix.com/GPX/1/0"><trk><trkseg><trkpt lat="1" lon="1"/><trkpt lat="1.1" lon="1"/></trkseg></trk></gpx>`, 'a.gpx')).toHaveLength(1);
  });

  it('reads the repo’s own Hex traverse', () => {
    const text = readFileSync('../data/multi-day/hex-traverse.gpx', 'utf8');
    const [t, ...rest] = parseGpx(text, 'hex-traverse.gpx');
    expect(rest).toEqual([]);
    expect(t.name).toBe('Hex traverse: Fairy Glen to Waaihoek');
    expect(t.segments.reduce((n, s) => n + s.length, 0)).toBe(728);
    expect(t.marks).toHaveLength(20);
    expect(t.marks[1]).toEqual({ lon: 19.319587, lat: -33.488283, name: 'Pells Hut' });
  });

  it('refuses what is not GPX, in a sentence', () => {
    expect(refusal('hello')).toBe("This isn't a GPX file.");
    expect(refusal('<gpx><trk>')).toBe("This isn't a GPX file.");
    expect(refusal('<kml><Document/></kml>')).toBe("This isn't a GPX file.");
    expect(refusal('')).toBe("This isn't a GPX file.");
  });

  it('refuses a GPX with nothing to draw', () => {
    expect(refusal(gpx('<wpt lat="1" lon="1"/>'))).toBe('This GPX file has no route in it.');
    expect(refusal(gpx('<trk><trkseg><trkpt lat="1" lon="1"/></trkseg></trk>'))).toBe('This GPX file has no route in it.');
  });

  it('refuses a file over 20 MB before reading it', () => {
    expect(MAX_GPX_BYTES).toBe(20_000_000);
    expect(refusal('<gpx>' + ' '.repeat(MAX_GPX_BYTES) + '</gpx>')).toBe('This file is too big to import (20 MB at most).');
  });
});
