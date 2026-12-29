import { get } from 'svelte/store';
import { describe, expect, it } from 'vitest';
import { batterySaver, trackStepM, liveIntervalMs, readStoredSaver, drainPerHour } from './power';
import { batteryBaseline } from './power';

describe('battery saver', () => {
  it('is off by default and remembered when on', () => {
    expect(readStoredSaver(null)).toBe(false);
    expect(readStoredSaver('1')).toBe(true);
  });
  it('records less often and updates the dot less often when on', () => {
    batterySaver.set(false);
    expect(trackStepM(get(batterySaver))).toBe(5);
    expect(liveIntervalMs(get(batterySaver))).toBe(10_000);
    expect(trackStepM(true)).toBe(40);
    expect(liveIntervalMs(true)).toBe(30_000);
  });
});

describe('drainPerHour', () => {
  it('is the battery used per hour between two readings, once there is half an hour to go on', () => {
    expect(drainPerHour({ level: 0.9, at: 0 }, { level: 0.86, at: 3600_000 })).toBe(4);
    expect(drainPerHour({ level: 0.9, at: 0 }, { level: 0.89, at: 10 * 60_000 })).toBeNull();
  });
  it('is null while charging pushes the level up', () => {
    expect(drainPerHour({ level: 0.5, at: 0 }, { level: 0.7, at: 3600_000 })).toBeNull();
  });
});

describe('batteryBaseline', () => {
  const at = (level: number, min: number) => ({ level, at: min * 60_000 });
  it('starts when recording starts and keeps it while recording', () => {
    expect(batteryBaseline(null, true, at(0.9, 0))).toEqual(at(0.9, 0));
    expect(batteryBaseline(at(0.9, 0), true, at(0.8, 60))).toEqual(at(0.9, 0));
  });
  it('is dropped when recording stops', () => {
    expect(batteryBaseline(at(0.9, 0), false, at(0.8, 60))).toBeNull();
  });
  it('starts again after charging from a power bank', () => {
    expect(batteryBaseline(at(0.5, 0), true, at(0.7, 60))).toEqual(at(0.7, 60));
  });
});
