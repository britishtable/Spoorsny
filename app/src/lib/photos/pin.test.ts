import { describe, expect, it } from 'vitest';
import { pinByPlace, pinByTime, pinFor, PIN_TIME_SLACK_MS } from './pin';
import type { TrackPt } from '$lib/tracks/gpx';
import { haversineM } from '$lib/map/snap';

// About 100 m of latitude.
const STEP = 100 / 111_195;
const LON = 18.42;
const T0 = Date.UTC(2026, 11, 21, 8, 0, 0);
const MIN = 60_000;

const at = (i: number, timeMs: number | null): TrackPt => [LON, -33.95 + i * STEP, null, timeMs];

describe('pinByTime', () => {
  it('timeHalfwayBetweenTwoPointsPinsHalfway', () => {
    const seg = [at(0, T0), at(1, T0 + 60_000)];
    const pin = pinByTime([seg], T0 + 30_000)!;
    expect(pin.alongM).toBeCloseTo(50, 0);
    expect(Math.abs(pin.alongM - 50)).toBeLessThan(0.5);
    expect(pin.lon).toBeCloseTo(LON, 9);
    expect(pin.lat).toBeCloseTo(-33.95 + STEP / 2, 9);
  });

  it('withinSlackBeforeStartPinsAtStart', () => {
    const seg = [at(0, T0), at(1, T0 + MIN), at(2, T0 + 2 * MIN)];
    const pin = pinByTime([seg], T0 - 9 * MIN)!;
    expect(pin).toEqual({ lon: LON, lat: -33.95, alongM: 0 });
    expect(pinByTime([seg], T0 - 11 * MIN)).toBeNull();
    expect(PIN_TIME_SLACK_MS).toBe(10 * MIN);
  });

  it('afterEndWithinSlackPinsAtEnd', () => {
    const seg = [at(0, T0), at(1, T0 + MIN), at(2, T0 + 2 * MIN)];
    const pin = pinByTime([seg], T0 + 2 * MIN + 5 * MIN)!;
    expect(pin.lat).toBeCloseTo(-33.95 + 2 * STEP, 9);
    expect(pin.alongM).toBeCloseTo(haversineM([LON, -33.95], [LON, -33.95 + 2 * STEP]), 1);
    expect(pinByTime([seg], T0 + 2 * MIN + 11 * MIN)).toBeNull();
  });

  it('anotherDayIsNull', () => {
    const seg = [at(0, T0), at(1, T0 + MIN)];
    expect(pinByTime([seg], T0 + 24 * 60 * MIN)).toBeNull();
    expect(pinByTime([seg], T0 - 24 * 60 * MIN)).toBeNull();
  });

  it('timeInAGapPinsAtTheNearerEnd', () => {
    const first = [at(0, T0), at(1, T0 + 10 * MIN)];
    // The second segment starts 5 steps further on: that gap is never walked.
    const second = [at(6, T0 + 40 * MIN), at(7, T0 + 50 * MIN)];
    const one = pinByTime([first, second], T0 + 15 * MIN)!;
    expect(one.lat).toBeCloseTo(-33.95 + STEP, 9);
    const firstLen = haversineM([LON, -33.95], [LON, -33.95 + STEP]);
    expect(one.alongM).toBeCloseTo(firstLen, 1);
    const two = pinByTime([first, second], T0 + 35 * MIN)!;
    expect(two.lat).toBeCloseTo(-33.95 + 6 * STEP, 9);
    expect(two.alongM).toBeCloseTo(firstLen, 1);
  });

  it('rounds alongM to 0.1 m', () => {
    const seg = [at(0, T0), at(1, T0 + 60_000)];
    const pin = pinByTime([seg], T0 + 20_000)!;
    expect(Math.round(pin.alongM * 10) / 10).toBe(pin.alongM);
  });
});

describe('pinByPlace', () => {
  it('trackWithoutTimesPinsByPlaceOnly', () => {
    const seg = [at(0, null), at(1, null), at(2, null)];
    expect(pinByTime([seg], T0)).toBeNull();
    // 80 m east of the line, level with its middle point.
    const kx = 111_195 * Math.cos((33.95 * Math.PI) / 180);
    const place = { lon: LON + 80 / kx, lat: -33.95 + 1.5 * STEP };
    const pin = pinByPlace([seg], place.lon, place.lat)!;
    expect(pin.lon).toBeCloseTo(LON, 9);
    expect(pin.lat).toBeCloseTo(-33.95 + 1.5 * STEP, 7);
    expect(Math.abs(pin.alongM - 150)).toBeLessThan(0.5);
    expect(pinByPlace([seg], LON + 150 / kx, place.lat)).toBeNull();
  });
});

describe('pinFor', () => {
  it('pinForPrefersTime', () => {
    const seg = [at(0, T0), at(1, T0 + MIN), at(2, T0 + 2 * MIN), at(3, T0 + 3 * MIN)];
    const pin = pinFor([seg], T0, { lon: LON, lat: -33.95 + 3 * STEP })!;
    expect(pin.alongM).toBe(0);
  });

  it('falls back to place when the time is outside the track', () => {
    const seg = [at(0, T0), at(1, T0 + MIN), at(2, T0 + 2 * MIN)];
    const pin = pinFor([seg], T0 + 24 * 60 * MIN, { lon: LON, lat: -33.95 + 2 * STEP })!;
    expect(pin.lat).toBeCloseTo(-33.95 + 2 * STEP, 9);
  });

  it('nullTimeAndNullPlaceIsNull', () => {
    const seg = [at(0, T0), at(1, T0 + MIN)];
    expect(pinFor([seg], null, null)).toBeNull();
  });

  it('emptySegmentsAreNull', () => {
    expect(pinFor([], T0, { lon: LON, lat: -33.95 })).toBeNull();
    expect(pinFor([[]], T0, { lon: LON, lat: -33.95 })).toBeNull();
  });
});
