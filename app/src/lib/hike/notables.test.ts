import { PbfWriter } from 'pbf';
import { describe, expect, it, vi } from 'vitest';
import type { Landmark } from '../map/landmarks';
import type { Point3 } from '../map/profile';
import {
  archiveTileFetch,
  hikeCandidates,
  notablesFromTile,
  tilesCovering,
  type TileFetch
} from './notables';

const phone = vi.hoisted(() => {
  let markFound = () => {};
  const found = new Promise<void>((resolve) => (markFound = resolve));
  /** What openArchive reads: the site until the phone's copy is registered. */
  const state = { from: 'site', opened: 0 };
  return { state, found, markFound: () => markFound() };
});
vi.mock('../map/tiles', () => ({
  whenArchivesFound: () => phone.found,
  openArchive: () => {
    phone.state.opened++;
    const from = phone.state.from;
    return { getZxy: async () => ({ data: new TextEncoder().encode(from).buffer }) };
  }
}));

// A z14 tile by Skeleton Gorge. One tile unit is about half a metre of ground here.
const Z = 14;
const TX = 9030;
const TY = 9828;
const EXTENT = 4096;

function lonLat(px: number, py: number, tx = TX, ty = TY): [number, number] {
  const n = 2 ** Z;
  const lon = ((tx + px / EXTENT) / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + py / EXTENT)) / n))) * 180) / Math.PI;
  return [lon, lat];
}

interface Feature {
  props: Record<string, string>;
  /** One point, or a line of them, in tile units. */
  geom: [number, number][];
}

const zig = (n: number) => (n << 1) ^ (n >> 31);

function commands(geom: [number, number][]): number[] {
  const [first, ...rest] = geom;
  const out = [9, zig(first[0]), zig(first[1])];
  if (!rest.length) return out;
  out.push((rest.length << 3) | 2);
  let [x, y] = first;
  for (const [nx, ny] of rest) {
    out.push(zig(nx - x), zig(ny - y));
    [x, y] = [nx, ny];
  }
  return out;
}

function tile(layers: Record<string, Feature[]>): ArrayBuffer {
  const pbf = new PbfWriter();
  for (const [name, features] of Object.entries(layers)) {
    pbf.writeMessage(3, (_: null, layer: PbfWriter) => {
      const keys: string[] = [];
      const values: string[] = [];
      const index = (list: string[], v: string) => (list.includes(v) ? list.indexOf(v) : list.push(v) - 1);
      layer.writeVarintField(15, 2);
      layer.writeStringField(1, name);
      for (const f of features) {
        const tags = Object.entries(f.props).flatMap(([k, v]) => [index(keys, k), index(values, v)]);
        layer.writeMessage(2, (_: null, out: PbfWriter) => {
          out.writePackedVarint(2, tags);
          out.writeVarintField(3, f.geom.length > 1 ? 2 : 1);
          out.writePackedVarint(4, commands(f.geom));
        }, null);
      }
      for (const k of keys) layer.writeStringField(3, k);
      for (const v of values) {
        layer.writeMessage(4, (_: null, out: PbfWriter) => out.writeStringField(1, v), null);
      }
      layer.writeVarintField(5, EXTENT);
    }, null);
  }
  const bytes = pbf.finish();
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** West to east across the middle of the tile. */
const ROUTE: Point3[] = [lonLat(200, 2000), lonLat(3800, 2000)];
const NAMES = ['Skeleton Gorge'];
const path = (name: string, ...geom: [number, number][]): Feature => ({
  props: { highway: 'path', name },
  geom
});

const FIXTURE = tile({
  pois: [
    { props: { kind: 'viewpoint', name: 'Breakfast Rock' }, geom: [[600, 1950]] },
    { props: { kind: 'waterfall' }, geom: [[1000, 2050]] },
    { props: { kind: 'toilets' }, geom: [[1200, 2000]] }
  ],
  peaks: [
    { props: { name: "Maclear's Beacon", ele: '1086' }, geom: [[1500, 1900]] },
    { props: { ele: '900' }, geom: [[1600, 1900]] }
  ],
  paths: [
    // Only its two ends are vertices, far from the route: it is the line that crosses.
    path('Smuts Track', [2000, 1000], [2000, 3000]),
    // Along the route, then away from it: the route itself, by name.
    path('Skeleton Gorge', [200, 2005], [3800, 2005], [3800, 2600]),
    { props: { highway: 'path' }, geom: [[2500, 1000], [2500, 3000]] }
  ]
});

describe('notablesFromTile', () => {
  it('reads viewpoints, water, named peaks and named junctions', () => {
    const got = notablesFromTile(FIXTURE, Z, TX, TY, NAMES, ROUTE);
    expect(got.map((c) => [c.kind, c.name, c.own])).toEqual([
      ['viewpoint', 'Breakfast Rock', false],
      ['waterfall', 'Waterfall', false],
      ['peak', "Maclear's Beacon", false],
      ['junction', 'Smuts Track', false]
    ]);
    const [lon, lat] = lonLat(2000, 2000);
    expect(got[3].lon).toBeCloseTo(lon, 4);
    expect(got[3].lat).toBeCloseTo(lat, 4);
    expect(got[0].lon).toBeCloseTo(lonLat(600, 1950)[0], 6);
  });

  it('keeps gates, caves and water points', () => {
    const buf = tile({
      pois: ['gate', 'cave', 'water'].map((kind, i) => ({ props: { kind }, geom: [[500 + i * 100, 2000]] }))
    });
    expect(notablesFromTile(buf, Z, TX, TY, NAMES).map((c) => c.name)).toEqual(['Gate', 'Cave', 'Water']);
  });

  it('yields nothing from a tile with no pois, peaks or paths layer', () => {
    const buf = tile({ roads: [{ props: { highway: 'service' }, geom: [[0, 0], [100, 100]] }] });
    expect(notablesFromTile(buf, Z, TX, TY, NAMES, ROUTE)).toEqual([]);
  });
});

describe('junctions', () => {
  const junctions = (...paths: Feature[]) =>
    notablesFromTile(tile({ paths }), Z, TX, TY, NAMES, ROUTE).map((c) => c.name);

  it('needs the path to go more than 40 m from the route', () => {
    expect(junctions(path('Stub', [2000, 2000], [2000, 2060]))).toEqual([]);
    expect(junctions(path('Contour', [500, 2020], [1500, 2020]))).toEqual([]);
    expect(junctions(path('Spur', [2000, 2000], [2000, 2120]))).toEqual(['Spur']);
  });

  it('needs the path to come within 15 m of the route', () => {
    expect(junctions(path('Near miss', [2000, 2040], [2000, 3000]))).toEqual([]);
  });

  it('matches the route names whatever their case', () => {
    expect(junctions(path('skeleton gorge', [2000, 1000], [2000, 3000]))).toEqual([]);
  });

  it('counts each crossing of a path once', () => {
    const got = junctions(
      path('Smuts Track', [1000, 1000], [1000, 3000], [3000, 3000], [3000, 1000]),
      path('Smuts Track', [1000, 1900], [1000, 2100])
    );
    expect(got).toEqual(['Smuts Track', 'Smuts Track']);
  });
});

describe('tilesCovering', () => {
  it('takes the two tiles under a 2 km line', () => {
    const line: Point3[] = [lonLat(2048, 2048), lonLat(2048, 2048, TX + 1)];
    expect(tilesCovering(line, Z)).toEqual([
      [Z, TX, TY],
      [Z, TX + 1, TY]
    ]);
  });

  it('takes the neighbour of a line that runs within the padding of an edge', () => {
    const line: Point3[] = [lonLat(1000, 30), lonLat(3000, 30)];
    expect(tilesCovering(line, Z, 60)).toEqual([
      [Z, TX, TY - 1],
      [Z, TX, TY]
    ]);
    expect(tilesCovering(line, Z, 0)).toEqual([[Z, TX, TY]]);
  });
});

describe('hikeCandidates', () => {
  const route: Point3[] = [lonLat(200, 2000), lonLat(3000, 2000, TX + 1)];
  const own: Landmark[] = [
    { name: 'The Hut', kind: 'hut', lon: 18.42, lat: -33.98, text: '', sources: [] }
  ];
  /** The two tiles share a buffered viewpoint and a path that leaves through their edge. */
  const tiles: Record<string, ArrayBuffer> = {
    [`${TX}/${TY}`]: tile({
      pois: [{ props: { kind: 'viewpoint' }, geom: [[4110, 2000]] }],
      paths: [path('Ridge Path', [4050, 2000], [4140, 2060])]
    }),
    [`${TX + 1}/${TY}`]: tile({
      pois: [{ props: { kind: 'viewpoint' }, geom: [[14, 2000]] }],
      paths: [path('Ridge Path', [20, 2040], [200, 2160])]
    })
  };
  const fetchTile: TileFetch = async (_z, x, y) => tiles[`${x}/${y}`] ?? null;

  it('adds the own landmarks, drops buffered doubles and joins a path across tiles', async () => {
    const got = await hikeCandidates(route, fetchTile, own, NAMES);
    expect(got.map((c) => [c.kind, c.name, c.own])).toEqual([
      ['hut', 'The Hut', true],
      ['viewpoint', 'Viewpoint', false],
      ['junction', 'Ridge Path', false]
    ]);
    expect(new Set(got.map((c) => c.id)).size).toBe(3);
  });

  it('keeps the own landmarks when the archive cannot be read, and says so once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const got = await hikeCandidates(route, () => Promise.reject(new Error('gone')), own, NAMES);
    expect(got.map((c) => c.name)).toEqual(['The Hut']);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('says nothing when only some tiles cannot be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const some: TileFetch = (z, x, y) =>
      x === TX ? Promise.reject(new Error('gone')) : fetchTile(z, x, y);
    await hikeCandidates(route, some, own, NAMES);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('archiveTileFetch', () => {
  it('opens the archive only once the phone has been searched, and only once', async () => {
    const fetchTile = archiveTileFetch('cape-town');
    const first = fetchTile(14, TX, TY);
    await Promise.resolve();
    expect(phone.state.opened).toBe(0);

    phone.state.from = 'phone';
    phone.markFound();
    const text = async (buf: Promise<ArrayBuffer | null>) => new TextDecoder().decode((await buf)!);
    expect(await text(first)).toBe('phone');
    expect(await text(fetchTile(14, TX, TY + 1))).toBe('phone');
    expect(phone.state.opened).toBe(1);
  });
});
