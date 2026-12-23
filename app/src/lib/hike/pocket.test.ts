import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { get } from 'svelte/store';
import type { HikePlan } from './plan';
import type { AheadItem } from './ahead';

const f = vi.hoisted(() => ({
  native: true,
  setAlerts: vi.fn(),
  clearAlerts: vi.fn()
}));
vi.mock('svelte/store', (original) => original());
vi.mock('../native/flag', () => ({
  get NATIVE() { return f.native; }
}));
vi.mock('../native/track-recorder-plugin', () => ({
  TrackRecorder: { setAlerts: f.setAlerts, clearAlerts: f.clearAlerts }
}));

const load = async () => {
  vi.resetModules();
  return import('./pocket');
};

const plan: HikePlan = {
  source: 'route',
  routeIds: ['r1'],
  label: 'Test route',
  shape: 'out-and-back',
  coords: [[18.4, -34, 120], [18.4, -33.99, 140], [18.41, -33.98]],
  regionId: 'cape'
};
const item = (id: string, kind: string, own: boolean, side: 'left' | 'right', alongM: number): AheadItem =>
  ({ id, name: `Name ${id}`, kind, own, lon: 18.4, lat: -34, alongM, offM: 10, side });
const items = [item('w', 'waterfall', false, 'left', 400), item('o', 'bench', true, 'right', 900), item('x', 'other', false, 'left', 1500)];
const session = (over: Partial<{ record: boolean; plan: HikePlan }> = {}) =>
  ({ hikeId: 'hike-1', plan, items, record: true, ...over });

beforeEach(() => {
  localStorage.clear();
  f.native = true;
  f.setAlerts.mockReset().mockResolvedValue(undefined);
  f.clearAlerts.mockReset().mockResolvedValue(undefined);
});

describe('pocketAlerts', () => {
  it('starts off with nothing stored, and stores only what the hiker sets', async () => {
    const { pocketAlerts } = await load();
    expect(get(pocketAlerts)).toBe(false);
    expect(localStorage.getItem('ks-pocket-alerts')).toBeNull();
    pocketAlerts.set(true);
    expect(localStorage.getItem('ks-pocket-alerts')).toBe('1');
    const again = await load();
    expect(get(again.pocketAlerts)).toBe(true);
  });
});

describe('alertPayload', () => {
  it('carries the numbers hiking mode uses, exactly', async () => {
    const { alertPayload } = await load();
    const ahead = await import('./ahead');
    const status = await import('../position/route-status');
    const progress = await import('./progress');
    const p = alertPayload('hike-1', plan, items);
    expect(p.settings).toEqual({
      noticeNearM: ahead.NOTICE_NEAR_M,
      noticeFarM: ahead.NOTICE_FAR_M,
      spacingM: ahead.NOTICE_SPACING_M,
      offRouteM: status.OFF_ROUTE_M,
      backOnM: status.BACK_ON_M,
      turnEndM: progress.TURN_END_M,
      turnFallM: progress.TURN_FALL_M
    });
  });

  it('gives the line as [lon, lat], the shape, and each item with its side as drawn and its rank', async () => {
    const { alertPayload } = await load();
    const { noticeRank } = await import('./ahead');
    const p = alertPayload('hike-1', plan, items);
    expect(p.hikeId).toBe('hike-1');
    expect(p.line).toEqual([[18.4, -34], [18.4, -33.99], [18.41, -33.98]]);
    expect(p.outAndBack).toBe(true);
    expect(p.items).toEqual([
      { id: 'w', name: 'Name w', alongM: 400, side: 'left', rank: noticeRank(items[0]) },
      { id: 'o', name: 'Name o', alongM: 900, side: 'right', rank: noticeRank(items[1]) },
      { id: 'x', name: 'Name x', alongM: 1500, side: 'left', rank: noticeRank(items[2]) }
    ]);
    // Own landmarks first, then by kind, unknown kinds last.
    expect(p.items[1].rank).toBeLessThan(p.items[0].rank);
    expect(p.items[0].rank).toBeLessThan(p.items[2].rank);
    expect(alertPayload('hike-1', { ...plan, shape: 'loop' }, items).outAndBack).toBe(false);
  });
});

describe('syncPocketAlerts', () => {
  it('hands the payload to the recorder once, in the app, when recording and on', async () => {
    const { syncPocketAlerts, alertPayload } = await load();
    await syncPocketAlerts(session(), true);
    expect(f.setAlerts).toHaveBeenCalledOnce();
    expect(f.setAlerts).toHaveBeenCalledWith(alertPayload('hike-1', plan, items));
    expect(f.clearAlerts).not.toHaveBeenCalled();
  });

  it('never calls the recorder on the website', async () => {
    f.native = false;
    const { syncPocketAlerts } = await load();
    await syncPocketAlerts(session(), true);
    await syncPocketAlerts(session(), false);
    await syncPocketAlerts(null, false);
    expect(f.setAlerts).not.toHaveBeenCalled();
    expect(f.clearAlerts).not.toHaveBeenCalled();
  });

  it('clears instead when not recording, off, without a line or without a hike', async () => {
    const { syncPocketAlerts } = await load();
    await syncPocketAlerts(session({ record: false }), true);
    await syncPocketAlerts(session(), false);
    await syncPocketAlerts(session({ plan: { ...plan, coords: [[18.4, -34]] } }), true);
    await syncPocketAlerts(null, true);
    expect(f.setAlerts).not.toHaveBeenCalled();
    expect(f.clearAlerts).toHaveBeenCalledTimes(4);
  });

  it('swallows the recorder refusing', async () => {
    f.setAlerts.mockRejectedValue({ code: 'BAD_ALERTS' });
    f.clearAlerts.mockRejectedValue(new Error('gone'));
    const { syncPocketAlerts } = await load();
    await expect(syncPocketAlerts(session(), true)).resolves.toBeUndefined();
    await expect(syncPocketAlerts(session(), false)).resolves.toBeUndefined();
  });
});

describe('the page never alerts by itself', () => {
  it('no module in lib/hike vibrates', () => {
    const dir = join(process.cwd(), 'src/lib/hike');
    const sources = readdirSync(dir).filter((n) => n.endsWith('.ts') && !n.endsWith('.test.ts'));
    expect(sources.length).toBeGreaterThan(5);
    for (const n of sources) expect(readFileSync(join(dir, n), 'utf8'), n).not.toMatch(/navigator\s*\.\s*vibrate/);
  });
});
