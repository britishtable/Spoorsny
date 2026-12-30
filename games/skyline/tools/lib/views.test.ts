/** The committed views, whatever they were made from; and the sample ones against their own land. */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import list from '../../src/content/views.json';
import type { Content, View } from '../../src/content/types';
import { areaFinder } from './areas';
import { gridGround, latOf, lonOf } from './ground';
import { audit, CLEAR, knownPeaks, pickViews, standsOf } from './pick';
import { sampleLand, SAMPLE_REGION } from './sampleland';
import { clearLine, sight } from './sight';
import { isOpenSea } from './coast';
import { toSheet } from './sketch';
import { TRUTHS } from './truths';

const content = list as Content, dir = new URL('../../public/views/', import.meta.url);
const views = content.views.map((e) => JSON.parse(readFileSync(new URL(`${e.id}.json`, dir), 'utf8')) as View);

describe('the committed views', () => {
  it('are listed and present, one file each', () => expect(readdirSync(dir).sort()).toEqual(content.views.map((v) => `${v.id}.json`).sort()));
  it('are each sound: the mark on its ridge, four different names, one of them right', () => { for (const v of views) expect(audit(v), v.id).toEqual([]); });
  it('match the list', () => content.views.forEach((e, i) => expect([e.peak, e.from, e.region, e.find]).toEqual([views[i].peaks[views[i].answer].name, views[i].from.name, views[i].region, !!views[i].find])));
  it('are enough for a round', () => { for (const level of [1, 2, 3]) expect(content.views.filter((v) => v.level === level).length).toBeGreaterThan(3); });
});

describe.runIf(content.sample)('the sample views, against the land they were made from', () => {
  const { ground: g, names } = sampleLand();
  it('is nowhere near real land, and says it is made up', () => {
    const { ox, oy, w, h } = g.grid;
    for (const [x, y] of [[0, 0], [w, 0], [0, h], [w, h]]) expect(isOpenSea(lonOf(ox + x), latOf(oy + y))).toBe(true);
    expect(content.regions).toEqual([SAMPLE_REGION]); expect(SAMPLE_REGION.label).toMatch(/made up/);
  });
  it('shows every named summit where it is, seen by both methods, and the answer with room to spare', () => {
    const peaks = knownPeaks(g, names, () => 1), stands = standsOf(g, names, peaks, () => 1);
    for (const v of views) {
      const eye = stands.find((q) => q.name === v.from.name)!.eye, frame = { bearing: v.bearing, fov: v.fov, tall: v.tall, top: 0 };
      // The sheet's top is not stored: the answer's own place gives it back.
      const a = v.peaks[v.answer], ka = peaks.find((p) => p.name === a.name)!, base = toSheet(frame, 0, sight(g, eye, [ka.lon, ka.lat], ka.h).el)[1] - a.at![1];
      v.peaks.forEach((p, i) => {
        if (!p.at) return;
        const k = peaks.find((q) => q.name === p.name)!, s = sight(g, eye, [k.lon, k.lat], k.h), [x, y] = toSheet(frame, s.az, s.el);
        expect(s.seen && clearLine(g, eye, [k.lon, k.lat], k.h), `${p.name} in ${v.id}`).toBe(true);
        expect(Math.hypot(x - p.at[0], y - base - p.at[1]), `${p.name} in ${v.id}`).toBeLessThan(8);
        if (i === v.answer) expect(s.clear).toBeGreaterThanOrEqual(CLEAR);
      });
    }
  });
});

describe('the picker', () => {
  // Three cones and a wall, on a small island: small enough to know the right answers by eye.
  const N = 460, ox = 557056, oy = 652000, z = new Float32Array(N * N);
  const cones: [string, number, number, number][] = [['North', 230, 60, 500], ['East', 400, 170, 420], ['Hidden', 90, 60, 260], ['West', 60, 200, 380], ['Middle East', 330, 90, 390]];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    let h = Math.hypot(i - 230, j - 230) < 215 ? 12 : 0;
    for (const [, x, y, t] of cones) h = Math.max(h, t * (1 - Math.hypot(i - x, j - y) / 26));
    if (Math.abs(i - 150) + Math.abs(j - 130) < 26) h = Math.max(h, 330);
    z[j * N + i] = h;
  }
  const g = gridGround({ ox, oy, w: N, h: N, z });
  const names = [...cones.map(([name, x, y, t]) => ({ name, kind: 'peak', lon: lonOf(ox + x + 0.5), lat: latOf(oy + y + 0.5), ele: t })), { name: 'South Beach', kind: 'viewpoint', lon: lonOf(ox + 230), lat: latOf(oy + 330) }];
  const run = () => pickViews({ id: 'test', label: 'Test' }, g, names, () => 1, 3), made = run();
  it('never asks about a summit behind a wall, nor says it is in the view', () => {
    const beach = made.filter((m) => m.view.from.name === 'South Beach');
    expect(beach.length).toBeGreaterThan(0);
    for (const { view } of beach) { expect(view.peaks[view.answer].name).not.toBe('Hidden'); expect(view.peaks.find((p) => p.name === 'Hidden')?.at).toBeUndefined(); }
  });
  it('asks nothing where the horizon could be missing something', () => {
    // The same island with unknown land all round it, which might hold anything up to 3500 m.
    const lost = gridGround(g.grid, () => false, () => 3500);
    expect(pickViews({ id: 'test', label: 'Test' }, lost, names, () => 1, 20)).toEqual([]);
  });
  it('gives the same views again from the same ground', () => {
    expect(JSON.stringify(run())).toBe(JSON.stringify(made));
  });
  it('refuses a listed height the ground does not bear out', () => {
    const wrong = names.map((n) => (n.name === 'North' ? { ...n, ele: 900 } : n));
    expect(knownPeaks(g, wrong, () => 1).find((p) => p.name === 'North')!.fair).toBe(false);
  });
});

describe('the data beside the repository', () => {
  const data = new URL('../../../../data/', import.meta.url), json = (f: string) => JSON.parse(readFileSync(new URL(f, data), 'utf8'));
  it.runIf(existsSync(data))('finds the guide area a peak is in', () => {
    const area = areaFinder(json('areas.json').areas, json('areas.geojson').features);
    expect(area(18.38914, -33.93504)?.id).toBe('table-mountain--lions-head');
    expect(area(18.44039, -33.95461)?.id).toBe('table-mountain--devils-peak');
    expect(area(18.35961, -34.08843)?.id).toBe('peninsula--chapmans-peak-drive-noordhoek');
    expect(area(24, -30)).toBeUndefined();
  });
  it('names real peaks in the truths', () => {
    for (const [region, truths] of Object.entries(TRUTHS)) {
      const peaks = new Set(json(`map-names-${region}.json`).names.filter((n: any) => n.kind === 'peak').map((n: any) => n.name));
      for (const [a, b] of truths) expect([a, b].filter((n) => !peaks.has(n))).toEqual([]);
    }
  });
});
