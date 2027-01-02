import { describe, expect, it, vi } from 'vitest';
import { readyLines, routeTop, type ReadyInput } from './readiness';
import type { Forecast } from '$lib/map/forecast';

const NOW = Date.parse('2026-12-22T12:00:00Z');
const forecast: Forecast = { key: 'k', fetchedAt: NOW - 2 * 3600_000, altitudeM: 1050, hours: [], days: [] };
const health = { notifications: true, batteryUnrestricted: true, powerSave: false };
const fixes = { download: vi.fn(async () => {}), updateForecast: vi.fn(async () => {}), settings: vi.fn(async () => {}), allow: vi.fn(async () => {}) };
const good: ReadyInput = {
  native: true, pack: { status: 'ready', progress: 1 }, packBytes: 48_000_000, routeSaved: true,
  forecast, now: NOW, position: null, health, battery: 64, fixes
};
const lines = (over: Partial<ReadyInput> = {}) => readyLines({ ...good, ...over });
const line = (id: string, over: Partial<ReadyInput> = {}) => lines(over).find((l) => l.id === id);

describe('readyLines', () => {
  it('says each thing is ready', () => {
    expect(lines().map((l) => [l.id, l.ok, l.text, l.fix?.label])).toEqual([
      ['map', true, 'Map downloaded', undefined],
      ['route', true, 'Route and write-up saved', undefined],
      ['forecast', true, 'Forecast saved, from 2 h ago', undefined],
      ['location', true, 'Location on and precise', undefined],
      ['recorder', true, 'Recorder ready', undefined],
      ['battery', true, 'Battery 64%', undefined]
    ]);
  });

  it('a map not on the phone gives its size and Download', async () => {
    const l = line('map', { pack: { status: 'absent', progress: 0 } })!;
    expect([l.ok, l.text, l.fix?.label]).toEqual([false, 'Map not downloaded (48 MB)', 'Download']);
    await l.fix!.run();
    expect(fixes.download).toHaveBeenCalledOnce();
    expect(line('map', { pack: { status: 'error', progress: 0 } })!.fix?.label).toBe('Download');
  });

  it('a paused map where there is no limit says nothing of Premium', () => {
    const l = line('map', { pack: { status: 'paused', progress: 0 }, beyondFree: false })!;
    expect([l.text, l.fix, l.premium]).toEqual(["This region's map is paused.", undefined, undefined]);
  });

  it('a map beyond the free one is not offered as a download, paused or not on the phone', () => {
    const says = (status: 'absent' | 'error' | 'paused' | 'ready') => {
      const l = line('map', { pack: { status, progress: 0 }, beyondFree: status !== 'ready' })!;
      return [l.ok, l.text, l.fix, l.premium];
    };
    const not = [false, "This region's map is not on this phone. Offline maps beyond your free one are part of Premium.", undefined, true];
    expect(says('absent')).toEqual(not);
    expect(says('error')).toEqual(not);
    expect(says('paused')).toEqual([false, "This region's map is paused. Offline maps beyond your free one are part of Premium.", undefined, true]);
    expect(says('ready')).toEqual([true, 'Map downloaded', undefined, undefined]);
  });

  it('a map on its way says how far, with nothing to tap; one not looked for yet says nothing', () => {
    const l = line('map', { pack: { status: 'downloading', progress: 0.4 } })!;
    expect([l.ok, l.text, l.fix]).toEqual([false, 'Map downloading, 40%', undefined]);
    expect(line('map', { pack: null })).toBeUndefined();
    expect(line('map', { pack: { status: 'unknown', progress: 0 } })).toBeUndefined();
  });

  it('a map with a newer one to be had is not ready, and offers Download', async () => {
    const l = line('map', { pack: { status: 'ready', progress: 1, version: 'a', updateTo: 'b' } })!;
    expect([l.ok, l.text, l.fix?.label]).toEqual([false, 'Map update available (48 MB)', 'Download']);
    fixes.download.mockClear();
    await l.fix!.run();
    expect(fixes.download).toHaveBeenCalledOnce();
  });

  it('location not asked for yet is no problem, and has no button', () => {
    expect(line('location', { position: 'prompt' })).toEqual({ id: 'location', ok: true, text: 'Start hike will ask for location' });
  });

  it('no forecast offers Update, and none where it cannot be asked for', () => {
    const l = line('forecast', { forecast: null })!;
    expect([l.ok, l.text, l.fix?.label]).toEqual([false, 'No forecast saved', 'Update']);
    expect(line('forecast', { forecast: null, fixes: {} })!.fix).toBeUndefined();
  });

  it('a route with nowhere to ask a forecast for has no forecast line', () => {
    expect(line('forecast', { forecast: undefined })).toBeUndefined();
  });

  it('approximate location offers Settings', () => {
    const l = line('location', { position: 'approximate' })!;
    expect([l.ok, l.text, l.fix?.label]).toEqual([false, 'Location is approximate', 'Settings']);
  });

  it('names the other location problems, and says nothing when it is not known', () => {
    expect(line('location', { position: 'denied' })!.text).toBe('Location is not allowed');
    expect(line('location', { position: 'off' })!.text).toBe('Location is switched off');
    expect(line('location', { position: 'off' })!.fix).toBeUndefined();
    expect(line('location', { position: 'unavailable' })!.ok).toBe(false);
    expect(line('location', { position: 'insecure' })!.ok).toBe(false);
    expect(line('location', { position: undefined })).toBeUndefined();
  });

  it('the recorder line is the first problem, with its fix', () => {
    const at = (h: Partial<typeof health>) => {
      const l = line('recorder', { health: { ...health, ...h } })!;
      return [l.ok, l.text, l.fix?.label];
    };
    expect(at({ batteryUnrestricted: false, notifications: false, powerSave: true }))
      .toEqual([false, 'Set battery use to Unrestricted', 'Open battery settings']);
    expect(at({ notifications: false, powerSave: true })).toEqual([false, 'Allow notifications', 'Allow']);
    expect(at({ powerSave: true })).toEqual([false, 'Power saving is on. It can pause location with the screen off.', undefined]);
    expect(line('recorder', { health: null })).toBeUndefined();
  });

  it('warns under 30% battery', () => {
    expect(line('battery', { battery: 22 })).toMatchObject({ ok: false, text: 'Battery 22%: charge before you go' });
    expect(line('battery', { battery: 30 })).toMatchObject({ ok: true, text: 'Battery 30%' });
    expect(line('battery', { battery: null })).toBeUndefined();
  });

  it('on the web only map and location', () => {
    const web = lines({ native: false, pack: null });
    expect(web.map((l) => l.id)).toEqual(['map', 'location']);
    expect(web[0]).toMatchObject({ ok: true, text: 'Map needs a connection on the website' });
    expect(web[0].fix).toBeUndefined();
  });
});

describe('routeTop', () => {
  it('is the highest point of the line that has a height', () => {
    expect(routeTop([[18.4, -33.9, 100], [18.41, -33.91, 640], [18.42, -33.92], [18.43, -33.93, 200]]))
      .toEqual({ lat: -33.91, lon: 18.41, altM: 640 });
    expect(routeTop([[18.4, -33.9]])).toBeNull();
    expect(routeTop([])).toBeNull();
  });
});
