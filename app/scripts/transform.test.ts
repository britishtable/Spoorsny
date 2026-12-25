import { describe, it, expect, vi } from 'vitest';
import { existsSync, readFileSync, readdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FeatureCollection, Polygon } from 'geojson';
import {
  transform, withShapes, withDistance, withPublishedLengths, withBasis, statValue, validateAreas, readNetwork, readRegionData, readLandmarks, readOverviews, validateOverviews, readMapNames, readTrailNotes, validatePlaceShapes, placeLabels, readPlaces, validatePlaces, locatePlaces, gateLandmarks, landmarkIndex, withExposure, readTrailheads, validateTrailheads, withTrailheads,
  type RawDataset, type RouteLines,
  withMapSummaries
} from './transform';
import type { AreasFile } from '../src/lib/data/area-map';
import type { RouteIndexEntry } from '../src/lib/data/types';

const raw: RawDataset = {
  attribution: 'x', source: 'y', license: 'z', generated: 'g', areas: [],
  routes: [
    {
      slug: 'kasteelspoort', title: 'Kasteelspoort',
      url: 'https://sites.google.com/site/mm/Home/tm/aw/kasteelspoort',
      area: ['tm', 'aw'], coords: { lat: -33.9, lon: 18.3, zoom: 16 },
      grade: '1 ***', grade_source: 'label',
      stats: { Time: '2 hrs', 'Height gain': '530m' },
      sections: { Overview: 'A path.' }, description: 'A path.',
      related: ['/site/mm/Home/tm/aw/other'], attachments: [],
      photos: { deck_ids: ['d1'], inline_urls: ['a', 'b'] }
    },
    {
      slug: 'other', title: 'Other',
      url: 'https://sites.google.com/site/mm/Home/tm/aw/other',
      area: ['tm', 'aw'], coords: null, grade: null, grade_source: null,
      stats: {}, sections: {}, description: 'Short note.',
      related: [], attachments: [], photos: { deck_ids: [], inline_urls: [] }
    }
  ]
};

describe('statValue', () => {
  it('matches keys case-insensitively', () => {
    expect(statValue({ 'Height Gain': '410m' }, 'height gain')).toBe('410m');
  });
});

describe('transform', () => {
  it('emits one index entry per route with a stable id', () => {
    expect(transform(raw).index.map((e) => e.id)).toEqual(['tm--aw--kasteelspoort', 'tm--aw--other']);
  });
  it('carries time and height gain out of the stats table', () => {
    const e = transform(raw).index[0];
    expect(e.time).toBe('2 hrs');
    expect(e.heightGain).toBe('530m');
  });
  it('marks entries with a stats table or labelled grade as full', () => {
    const { index } = transform(raw);
    expect(index[0].isFullEntry).toBe(true);
    expect(index[1].isFullEntry).toBe(false);
  });
  it('relates other routes sharing the same area path, excluding itself', () => {
    const kast = transform(raw).content.find((c) => c.id === 'tm--aw--kasteelspoort')!;
    expect(kast.related).toEqual([{ id: 'tm--aw--other', title: 'Other' }]);
  });
  it('counts photos without downloading any', () => {
    expect(transform(raw).content[0].photoCount).toBe(3);
  });
  it('produces globally unique ids', () => {
    const ids = transform(raw).index.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

function dataset(routes: Partial<RawDataset['routes'][number]>[]): RawDataset {
  return {
    routes: routes.map((r) => ({
      slug: 'x', title: 'X', url: 'u', area: ['a'], coords: null,
      grade: null, grade_source: null, stats: {}, sections: {},
      description: '', related: [], attachments: [],
      photos: { deck_ids: [], inline_urls: [] },
      ...r
    }))
  } as RawDataset;
}

describe('transform graded', () => {
  it('is true for a numbered grade, in the index and the per-route content', () => {
    const { index, content } = transform(dataset([{ grade: '3 ***: long prose' }]), {});
    expect(index[0].graded).toBe(true);
    expect(content[0].graded).toBe(true);
  });
  it('is false for a null grade', () => {
    const { index, content } = transform(dataset([{ grade: null }]), {});
    expect(index[0].graded).toBe(false);
    expect(content[0].graded).toBe(false);
  });
  it('is false for prose that merely starts with a grade-like word', () => {
    const { index, content } = transform(dataset([{ grade: 'Moderate walk with some scrambling' }]), {});
    expect(index[0].graded).toBe(false);
    expect(content[0].graded).toBe(false);
  });
});

describe('transform provenance', () => {
  it('labels a crawl coordinate as crawl when no location entry exists', () => {
    const raw = dataset([{ slug: 'kasteelspoort', coords: { lat: -33.97, lon: 18.39, zoom: 17 } }]);
    const { index } = transform(raw, {});
    expect(index[0].coords).toEqual({ lat: -33.97, lon: 18.39, zoom: 17 });
    expect(index[0].coordsSource).toBe('crawl');
    expect(index[0].coordsAccuracyM).toBeNull();
  });

  it('leaves an unlocated route with a null source', () => {
    const { index } = transform(dataset([{ slug: 'corridor-rib' }]), {});
    expect(index[0].coords).toBeNull();
    expect(index[0].coordsSource).toBeNull();
  });

  it('applies a location entry over a crawl coordinate', () => {
    const raw = dataset([{ slug: 'kasteelspoort', coords: { lat: -33.97, lon: 18.39, zoom: 17 } }]);
    const { index } = transform(raw, {
      'a--kasteelspoort': {
        coords: { lat: -33.98, lon: 18.4, zoom: 16 },
        source: 'curated'
      }
    });
    expect(index[0].coords).toEqual({ lat: -33.98, lon: 18.4, zoom: 16 });
    expect(index[0].coordsSource).toBe('curated');
  });

  it('locates a route from an area-approximate entry, carrying its radius', () => {
    // INVERTED in Phase 4c. This asserted the opposite until the map could draw
    // uncertainty: an area centroid rendered as a plain pin was indistinguishable
    // from a surveyed one, so the gate held it back. The pins layer now draws
    // such a route hollow always, and its accuracy circle when selected, so the
    // radius reaching the app is the point rather than the danger.
    const { index } = transform(dataset([{ slug: 'corridor-rib' }]), {
      'a--corridor-rib': {
        coords: { lat: -33.97, lon: 18.39, zoom: 11 },
        source: 'area-approx',
        accuracyM: 4200
      }
    });
    expect(index[0].coords).toEqual({ lat: -33.97, lon: 18.39, zoom: 11 });
    expect(index[0].coordsSource).toBe('area-approx');
    expect(index[0].coordsAccuracyM).toBe(4200);
  });

  it('carries no accuracy radius for a route located precisely', () => {
    // coordsAccuracyM is the discriminator the app reads to decide hollow vs
    // filled; a stray radius on a surveyed route would draw a circle around a
    // point that has none.
    const { index } = transform(dataset([{ slug: 'corridor-rib' }]), {
      'a--corridor-rib': { coords: { lat: -33.97, lon: 18.39, zoom: 15 }, source: 'curated' }
    });
    expect(index[0].coordsAccuracyM).toBeNull();
  });

  it('does not let an area-approximate entry override a crawl coordinate', () => {
    // NOT inverted with the gate, and deliberately so: this one was never about
    // the map's ability to draw uncertainty. An area centroid is strictly less
    // information than a coordinate for the route itself, so it is a fallback
    // for a route that has nothing, never a replacement for something better.
    // tools/geocode only emits area-approx as a last resort -- none of the 41
    // entries belongs to a route that already had crawl coords -- so this
    // guards a case the current data does not contain and a future re-crawl
    // could easily introduce.
    const raw = dataset([{ slug: 'kasteelspoort', coords: { lat: -33.97, lon: 18.39, zoom: 17 } }]);
    const { index } = transform(raw, {
      'a--kasteelspoort': {
        coords: { lat: -33.5, lon: 19.0, zoom: 11 },
        source: 'area-approx',
        accuracyM: 90000
      }
    });
    expect(index[0].coords).toEqual({ lat: -33.97, lon: 18.39, zoom: 17 });
    expect(index[0].coordsSource).toBe('crawl');
    expect(index[0].coordsAccuracyM).toBeNull();
  });

  it.each(['crawl', 'curated', 'osm-match'] as const)(
    'merges a %s location as before',
    (source) => {
      const { index } = transform(dataset([{ slug: 'corridor-rib' }]), {
        'a--corridor-rib': { coords: { lat: -33.97, lon: 18.39, zoom: 15 }, source }
      });
      expect(index[0].coords).toEqual({ lat: -33.97, lon: 18.39, zoom: 15 });
      expect(index[0].coordsSource).toBe(source);
    }
  );

  it('carries the matched OSM feature for an osm-match location', () => {
    const { index } = transform(dataset([{ slug: 'newlands-ravine' }]), {
      'a--newlands-ravine': {
        coords: { lat: -33.965, lon: 18.435, zoom: 15 },
        source: 'osm-match',
        osm: { type: 'node', id: 7, name: 'Newlands Ravine' }
      }
    });
    expect(index[0].coordsSource).toBe('osm-match');
    expect(index[0].coordsOsm).toEqual({ type: 'node', id: 7, name: 'Newlands Ravine' });
  });

  it('propagates provenance to the per-route content as well as the index', () => {
    const { content } = transform(dataset([{ slug: 'newlands-ravine' }]), {
      'a--newlands-ravine': {
        coords: { lat: -33.965, lon: 18.435, zoom: 15 },
        source: 'osm-match',
        osm: { type: 'node', id: 7, name: 'Newlands Ravine' }
      }
    });
    expect(content[0].coordsSource).toBe('osm-match');
    expect(content[0].coordsOsm).toEqual({ type: 'node', id: 7, name: 'Newlands Ravine' });
  });
});

describe('route lines', () => {
  function rawWith(slugs: string[]): RawDataset {
    return {
      routes: slugs.map((slug) => ({
        slug, title: slug, url: `https://example.test/${slug}`, area: ['Area'],
        coords: { lat: -34, lon: 18.4, zoom: 15 },
        grade: null, grade_source: null, stats: {}, sections: {}, description: '',
        related: [], attachments: [], photos: { deck_ids: [], inline_urls: [] }
      }))
    };
  }

  const line = (
    routeId: string,
    segmentId: string,
    role: string,
    coords: number[][] = [[18.4, -34.0], [18.401, -34.0]],
    name?: string,
    note?: string
  ) => ({
    geometry: { type: 'LineString' as const, coordinates: coords },
    properties: { routeId, segmentId, role, ...(name ? { name } : {}), ...(note ? { note } : {}) }
  });

  it('marks a route that has a drawn main', () => {
    const lines = { features: [line('area--with-line', 'area--with-line/main/main', 'main')] };
    const { index } = transform(rawWith(['with-line', 'without-line']), {}, [], lines);
    expect(index.find((e) => e.id === 'area--with-line')!.hasLine).toBe(true);
    // Never absent: the panel and the map both branch on it.
    expect(index.find((e) => e.id === 'area--without-line')!.hasLine).toBe(false);
  });

  it('carries each segment and its caption onto the route content', () => {
    // The picker needs the names and notes; only the map needs the geometry, so
    // the coordinates stay out of the per-route JSON entirely.
    const lines = {
      features: [
        line(
          'area--x', 'area--x/main/left-hand', 'main',
          undefined, 'Left Hand', 'The original line.'
        ),
        line(
          'area--x', 'area--x/approach/right-hand', 'approach',
          undefined, 'Right Hand', 'Steeper, and what most parties climb.'
        )
      ]
    };
    const { content } = transform(rawWith(['x']), {}, [], lines);
    expect(content[0].segments).toEqual([
      { segmentId: 'area--x/main/left-hand', role: 'main', name: 'Left Hand', note: 'The original line.' },
      { segmentId: 'area--x/approach/right-hand', role: 'approach', name: 'Right Hand', note: 'Steeper, and what most parties climb.' }
    ]);
  });

  it('gives a single unnamed segment an entry with no name', () => {
    const { content } = transform(rawWith(['x']), {}, [], {
      features: [line('area--x', 'area--x/main/main', 'main')]
    });
    expect(content[0].segments).toEqual([
      { segmentId: 'area--x/main/main', role: 'main', name: null, note: null }
    ]);
  });

  it('defaults to no segments when nothing has been drawn', () => {
    const { index, content } = transform(rawWith(['x']), {}, []);
    expect(index[0].hasLine).toBe(false);
    expect(content[0].segments).toEqual([]);
  });

  it('measures a drawn main so the panel can state it without the geometry', () => {
    const lines = {
      features: [
        line(
          'area--x', 'area--x/main/main', 'main',
          [[18.4, -34.0, 100], [18.401, -34.0, 200]]
        )
      ]
    };
    const { content } = transform(rawWith(['x']), {}, [], lines);
    expect(content[0].lineStats!.distanceM).toBeGreaterThan(80);
    expect(content[0].lineStats!.ascentM).toBe(100);
  });

  it('reports no ascent for a line drawn before heights were sampled', () => {
    // null, not zero: "we did not measure" and "it is flat" are different
    // claims, and the page must not make the second one.
    const lines = {
      features: [
        line('area--x', 'area--x/main/main', 'main', [[18.4, -34.0], [18.401, -34.0]])
      ]
    };
    const { content } = transform(rawWith(['x']), {}, [], lines);
    expect(content[0].lineStats!.ascentM).toBe(null);
    expect(content[0].lineStats!.distanceM).toBeGreaterThan(80);
  });

  it('has no stats at all for a route with nothing drawn', () => {
    const { content } = transform(rawWith(['x']), {}, []);
    expect(content[0].lineStats).toBe(null);
  });

  // Deliberately NOT a staleness check against the OSM extract. CI has no PBF
  // when unit tests run, so such a check could only ever take the degraded path
  // and fail for being right.
  it('every line in the committed file belongs to a real route', async () => {
    const { readFileSync, existsSync } = await import('node:fs');
    const { resolve, dirname } = await import('node:path');
    let root = process.cwd();
    while (!existsSync(resolve(root, 'data/routes.json')) && dirname(root) !== root) {
      root = dirname(root);
    }
    const linesPath = resolve(root, 'data/route-lines.geojson');
    const indexPath = resolve(root, 'app/static/data/routes-index.json');
    if (!existsSync(linesPath) || !existsSync(indexPath)) return;
    const lines = JSON.parse(readFileSync(linesPath, 'utf-8')) as RouteLines;
    const ids = new Set(
      (JSON.parse(readFileSync(indexPath, 'utf-8')) as { id: string }[]).map((e) => e.id)
    );
    for (const f of lines.features) expect(ids.has(f.properties.routeId)).toBe(true);
  });
});

describe('mentionedPaths', () => {
  const pathNames = [
    { name: 'Contour Path', segments: 27 },
    { name: 'India Venster', segments: 6 },
    { name: 'B', segments: 1 }
  ];

  const raw = (sections: Record<string, string>): RawDataset => ({
    routes: [
      {
        slug: 'a-route', title: 'A Route', url: 'https://example.invalid/a',
        area: ['Table-Mountain', 'atlantic-west'], coords: { lat: -33.95, lon: 18.4, zoom: 15 },
        grade: null, grade_source: null, stats: {}, sections,
        description: Object.values(sections).join('\n'), related: [], attachments: [],
        photos: { deck_ids: [], inline_urls: [] }
      }
    ]
  });

  it('records the paths a description names', () => {
    const { index } = transform(raw({ '': 'Join the Contour Path, then up India Venster.' }), {}, pathNames);
    expect(index[0].mentionedPaths).toEqual(['Contour Path', 'India Venster']);
  });

  it('is an empty array when a description names none', () => {
    const { index } = transform(raw({ '': 'A pleasant stroll.' }), {}, pathNames);
    expect(index[0].mentionedPaths).toEqual([]);
  });

  it("does not treat the grade 'B' as a path name", () => {
    const { index } = transform(raw({ '': "A fun 'B' grade scramble." }), {}, pathNames);
    expect(index[0].mentionedPaths).toEqual([]);
  });

  it('searches every section, not only the first', () => {
    const { index } = transform(
      raw({ '': 'Preamble.', 'Route Description': 'Follow the Contour Path.' }),
      {}, pathNames
    );
    expect(index[0].mentionedPaths).toEqual(['Contour Path']);
  });

  it('emits only names that were supplied — never an invented one', () => {
    // The anti-drift guarantee: whatever ends up on the map came from the
    // committed artifact, so the style and the data cannot disagree.
    const { index } = transform(raw({ '': 'Join the Contour Path.' }), {}, pathNames);
    const supplied = new Set(pathNames.map((p) => p.name));
    for (const name of index[0].mentionedPaths) expect(supplied.has(name)).toBe(true);
  });

  it('defaults to empty when no path names are supplied at all', () => {
    // A clean clone that has not run tools/pathnames must still build.
    const { index } = transform(raw({ '': 'Join the Contour Path.' }), {});
    expect(index[0].mentionedPaths).toEqual([]);
  });

  it('carries the same names onto the route content', () => {
    const { content } = transform(raw({ '': 'Up India Venster.' }), {}, pathNames);
    expect(content[0].mentionedPaths).toEqual(['India Venster']);
  });
});

const rawRoute = (slug: string) => ({
  slug, title: slug, url: `https://x/${slug}`, area: ['a', 'b'], depth: 3,
  coords: { lat: -33.96, lon: 18.4, zoom: 15 }, grade: null, grade_source: null,
  sections: {}, description: '', related: [], attachments: [],
  photos: { deck_ids: [], inline_urls: [] }, stats: {}
});

// `name` and `note` are OMITTED, not null: transform's RouteLineFeature
// declares them optional strings, matching what the editor writes.
const line = (routeId: string, segmentId: string, role: string, coords: number[][]) => ({
  geometry: { type: 'LineString' as const, coordinates: coords },
  properties: { routeId, segmentId, role }
});

describe('transform with segments', () => {
  const id = 'a--b--pimple';
  const raw = { routes: [rawRoute('pimple')] };
  const lines = {
    features: [
      line(id, `${id}/approach/k`, 'approach', [[18.40, -33.96, 50], [18.41, -33.96, 300]]),
      line(id, `${id}/main/main`, 'main', [[18.41, -33.96, 300], [18.43, -33.96, 500]]),
      line(id, `${id}/exit/d`, 'exit', [[18.43, -33.96, 500], [18.45, -33.96, 100]])
    ]
  };

  it('lists every segment with its role, in file order', () => {
    const { content } = transform(raw, {}, [], lines);
    expect(content[0].segments.map((s) => s.role)).toEqual(['approach', 'main', 'exit']);
  });

  it('measures the DEFAULT PLAN, not the longest segment', () => {
    const { content } = transform(raw, {}, [], lines);
    // approach climbs 250 m, main another 200 m — 450 together; the exit drops 400 m.
    expect(content[0].lineStats).toEqual({ distanceM: 4611, ascentM: 450, descentM: 400 });
  });

  it('has a line only when there is a main', () => {
    const orphan = { features: [lines.features[0]] };
    const { index } = transform(raw, {}, [], orphan);
    expect(index[0].hasLine).toBe(false);
    expect(transform(raw, {}, [], lines).index[0].hasLine).toBe(true);
  });

  it('reports null stats for a route with no main', () => {
    const orphan = { features: [lines.features[0]] };
    expect(transform(raw, {}, [], orphan).content[0].lineStats).toBeNull();
  });

  it('warns about a gap under 25 m but still builds', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const nudged = structuredClone(lines);
    nudged.features[0].geometry.coordinates[1] = [18.410001, -33.96, 300];
    transform(raw, {}, [], nudged);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('does not meet'));
    warn.mockRestore();
  });

  it('does not warn when an approach meets a SECOND main exactly', () => {
    // The resolved plan only pairs the approach against the FIRST main in
    // file order (main1) -- it never considers main2 at all. Judging the
    // warning by plan membership would therefore see this approach as
    // "unpaired" for main2 and wrongly warn about a 0 m gap. The predicate
    // must instead be checked locally, against each main in turn.
    const twoMains = {
      features: [
        line(id, `${id}/main/first`, 'main', [[18.41, -33.96, 300], [18.43, -33.96, 500]]),
        line(id, `${id}/main/second`, 'main', [[18.60, -33.96, 300], [18.62, -33.96, 500]]),
        line(id, `${id}/approach/to-second`, 'approach', [[18.59, -33.96, 50], [18.60, -33.96, 300]])
      ]
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    transform(raw, {}, [], twoMains);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('readNetwork', () => {
  it("returns the region's committed network", () => {
    const dir = mkdtempSync(join(tmpdir(), 'ks-net-'));
    writeFileSync(join(dir, 'network-hex-river.geojson'), '{"type":"FeatureCollection","features":[{"x":1}]}');
    expect(readNetwork(dir, 'hex-river').features).toHaveLength(1);
  });
  it('is an empty collection for a region without one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ks-net-'));
    expect(readNetwork(dir, 'cape-town')).toEqual({ type: 'FeatureCollection', features: [] });
  });
});

describe('readTrailNotes', () => {
  it("reads a region's trail notes, none when it has no file", () => {
    const dir = mkdtempSync(join(tmpdir(), 'ks-notes-'));
    writeFileSync(join(dir, 'trail-notes-cape-town.json'), '{"region":"cape-town","trails":[{"osmRelation":1}]}');
    expect(readTrailNotes(dir, 'cape-town').trails).toHaveLength(1);
    expect(readTrailNotes(dir, 'hex-river')).toEqual({ trails: [] });
  });
});

describe('readRegionData', () => {
  it("reads a region's trip file, empty when it has none", () => {
    const dir = mkdtempSync(join(tmpdir(), 'ks-trip-'));
    writeFileSync(join(dir, 'trip-hex-river.geojson'), '{"type":"FeatureCollection","features":[{"x":1}]}');
    expect(readRegionData(dir, 'trip', 'hex-river').features).toHaveLength(1);
    expect(readRegionData(dir, 'trip', 'cape-town')).toEqual({ type: 'FeatureCollection', features: [] });
  });
});

describe('readMapNames', () => {
  it("reads a region's map names, and is empty for a region with none", () => {
    const dir = mkdtempSync(join(tmpdir(), 'names-'));
    writeFileSync(join(dir, 'map-names-hex-river.json'), JSON.stringify({ names: [{ name: 'Tierkop', kind: 'peak', lon: 19.3, lat: -33.5 }] }));
    expect(readMapNames(dir, 'hex-river').names).toHaveLength(1);
    expect(readMapNames(dir, 'cape-town')).toEqual({ names: [] });
  });
});

describe('overviews', () => {
  const overview = { intro: 'i', find: [], how: [], picks: [{ route: 'a', why: 'w' }, { place: 'P', why: 'w' }], sources: [{ title: 't', url: 'u' }] };
  it("reads a region's overviews, none when it has no file", () => {
    const dir = mkdtempSync(join(tmpdir(), 'ks-ov-'));
    writeFileSync(join(dir, 'overviews-overberg.json'), JSON.stringify({ overviews: { explore: overview } }));
    expect(readOverviews(dir, 'overberg').overviews.explore?.intro).toBe('i');
    expect(readOverviews(dir, 'cape-town')).toEqual({ overviews: {} });
  });
  it('names a pick the app does not have, and an overview with no source', () => {
    expect(validateOverviews('r', { explore: overview }, new Set(['a']), new Set(['P']))).toEqual([]);
    expect(validateOverviews('r', { explore: { ...overview, sources: [] } }, new Set(), new Set())).toEqual([
      'overviews-r explore: no sources', 'overviews-r explore: no a', 'overviews-r explore: no P'
    ]);
  });
});

describe('readLandmarks', () => {
  it("reads a region's landmarks, empty when it has none", () => {
    const dir = mkdtempSync(join(tmpdir(), 'ks-lm-'));
    writeFileSync(join(dir, 'landmarks-hex-river.json'), '{"landmarks":[{"name":"A"}]}');
    expect(readLandmarks(dir, 'hex-river').landmarks).toHaveLength(1);
    expect(readLandmarks(dir, 'cape-town')).toEqual({ landmarks: [] });
  });
});

describe('landmarkIndex', () => {
  const lm = (id: string | undefined, name: string, kind: string) => ({ ...(id ? { id } : {}), name, kind, lon: 18.4, lat: -33.9, text: 't', sources: [] });
  it('lists each tickable landmark once, in id order: no trailhead, and no gate (a gate has no id)', () => {
    const got = landmarkIndex([
      { region: 'b', landmarks: [lm('b/hut', 'Hut', 'hut'), lm('b/start', 'Start', 'trailhead')] },
      { region: 'a', landmarks: [lm('a/peak', 'Peak', 'peak'), lm(undefined, 'Gate 1', 'park-gate')] }
    ]);
    expect(got).toEqual([
      { id: 'a/peak', region: 'a', name: 'Peak', kind: 'peak', lon: 18.4, lat: -33.9 },
      { id: 'b/hut', region: 'b', name: 'Hut', kind: 'hut', lon: 18.4, lat: -33.9 }
    ]);
  });
  it('has one row for every landmark in data/ that is not a trailhead', () => {
    const dir = join(process.cwd(), '../data');
    const files = readdirSync(dir).filter((f) => /^landmarks-.+\.json$/.test(f)).map((f) => JSON.parse(readFileSync(join(dir, f), 'utf-8')));
    const all = files.flatMap((f) => f.landmarks as { kind: string }[]);
    const index = landmarkIndex(files);
    expect(index).toHaveLength(all.filter((l) => l.kind !== 'trailhead').length);
    expect(index.some((r) => r.kind === 'trailhead' || r.kind === 'park-gate')).toBe(false);
    expect(index.length).toBeGreaterThan(500);
  });
});

describe('validateAreas', () => {
  type Shapes = FeatureCollection<Polygon, { areaId: string; parent: string | null }>;
  const entry = (area: string[], slug: string, coords = { lat: -33.95, lon: 18.4 }) =>
    ({ id: `${area.join('--').toLowerCase()}--${slug}`, area, coords } as unknown as RouteIndexEntry);
  const idx = [
    entry(['Table-Mountain'], 'a'),
    entry(['Cape-Country', 'Far'], 'z', { lat: -30.2, lon: 21.5 })
  ];
  const aId = 'table-mountain--a';
  const shape = (areaId: string) => ({
    type: 'Feature' as const, properties: { areaId, parent: null },
    geometry: { type: 'Polygon' as const, coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }
  });
  const shapes = (...ids: string[]): Shapes => ({ type: 'FeatureCollection', features: ids.map(shape) });
  const def = (popular: AreasFile['areas'][number]['popular'] = []) => ({
    id: 'table-mountain', name: 'T', short: 'T', parent: null, color: '#000', overview: 'o', popular
  });
  const good: AreasFile = { areas: [def([{ routeId: aId, sources: [{ title: 's' }] }])] };

  it('passes a consistent set', () => {
    expect(validateAreas(idx, good, shapes('table-mountain'))).toEqual([]);
  });
  it('accepts a region with one undefined guide area: it lists its routes flat', () => {
    const cederberg = entry(['cape-country', 'cederberg'], 'c', { lat: -32.4, lon: 19.2 });
    expect(validateAreas([...idx, cederberg], good, shapes('table-mountain'))).toEqual([]);
  });
  it('still reports an undefined area in a region that has defined ones', () => {
    const silvermine = entry(['peninsula', 'silvermine'], 's');
    expect(validateAreas([...idx, silvermine], good, shapes('table-mountain')).join('\n')).toMatch(/peninsula--silvermine has no entry/);
  });
  it('reports an in-region area with no entry', () => {
    expect(validateAreas(idx, { areas: [] }, shapes()).join('\n')).toMatch(/table-mountain.*no entry/);
  });
  it('reports an entry with no shape', () => {
    expect(validateAreas(idx, good, shapes()).join('\n')).toMatch(/table-mountain.*no shape/);
  });
  it('reports a shape with an unknown areaId', () => {
    expect(validateAreas(idx, good, shapes('table-mountain', 'nowhere')).join('\n')).toMatch(/nowhere.*unknown/);
  });
  it('reports a popular route that does not exist', () => {
    const f = { areas: [def([{ routeId: 'nope', sources: [{ title: 's' }] }])] };
    expect(validateAreas(idx, f, shapes('table-mountain')).join('\n')).toMatch(/nope.*does not exist/);
  });
  it('reports a popular pick from another area', () => {
    const f = { areas: [def([{ routeId: idx[1].id, sources: [{ title: 's' }] }])] };
    expect(validateAreas(idx, f, shapes('table-mountain')).join('\n')).toMatch(/not in area/);
  });
  it('reports a pick with no sources', () => {
    const f = { areas: [def([{ routeId: aId, sources: [] }])] };
    expect(validateAreas(idx, f, shapes('table-mountain')).join('\n')).toMatch(/no sources/);
  });
  it('passes on the real files', () => {
    // Built from the committed sources as main() does; nothing under static/.
    const rd = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf-8'));
    const opt = (p: string) => (existsSync(new URL(p, import.meta.url)) ? rd(p) : null);
    const { index } = transform(
      rd('../../data/routes.json') as RawDataset,
      opt('../../data/route-locations.json')?.locations ?? {},
      opt('../../data/osm-path-names.json')?.names ?? [],
      opt('../../data/route-lines.geojson') ?? { features: [] }
    );
    expect(validateAreas(index, rd('../../data/areas.json'), rd('../../data/areas.geojson'))).toEqual([]);
  });
});

describe('validatePlaceShapes', () => {
  const ring = [[18, -34], [18.1, -34], [18.1, -34.1], [18, -34]];
  const place = (p: Record<string, unknown>) => ({
    type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] },
    properties: { id: 'a', name: 'A', kind: 'forest', ha: 30, lz: 12, ...p }
  });
  const check = (...features: unknown[]) => validatePlaceShapes({ type: 'FeatureCollection', features } as never).join('\n');

  it('reports a missing id, name or a kind the map has no colour for', () => {
    expect(check(place({ id: undefined }))).toMatch(/no id/);
    expect(check(place({ name: '' }))).toMatch(/a: no name/);
    expect(check(place({ kind: 'meadow' }))).toMatch(/a: kind/);
    expect(check(place({ kind: undefined }))).toMatch(/a: kind/);
  });
  it('reports a label zoom or area that is not a number, and a shape that is not a polygon', () => {
    expect(check(place({ lz: undefined }))).toMatch(/a: no lz/);
    expect(check(place({ ha: '30' }))).toMatch(/a: no ha/);
    expect(check({ ...place({}), geometry: { type: 'Point', coordinates: [18, -34] } })).toMatch(/a: not a polygon/);
  });
  it('reports a duplicate id', () => {
    expect(check(place({}), place({ name: 'B' }))).toMatch(/a: id used twice/);
  });
  it('passes on the real file', () => {
    expect(validatePlaceShapes(realPlaces())).toEqual([]);
  });
});

const realPlaces = (p = '../../data/places.geojson') => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf-8'));

describe('placeLabels', () => {
  const inside = (ring: number[][], [x, y]: number[]) => {
    let hit = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i], [bx, by] = ring[j];
      if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) hit = !hit;
    }
    return hit;
  };
  it('puts the name inside a concave outline, where the centroid is not', () => {
    // A U: its middle is the gap between the arms.
    const u = [[0, 0], [10, 0], [10, 10], [7, 10], [7, 2], [3, 2], [3, 10], [0, 10], [0, 0]];
    const [f] = placeLabels({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [u] }, properties: { id: 'u' } }] } as never).features;
    expect(f.geometry.type).toBe('Point');
    expect(inside(u, f.geometry.coordinates)).toBe(true);
    expect(f.properties).toEqual({ id: 'u' });
  });
  it('gives every real outline one point inside it, with its properties', () => {
    const real = realPlaces();
    const labels = placeLabels(real).features;
    expect(labels.map((f) => f.properties)).toEqual(real.features.map((f: { properties: unknown }) => f.properties));
    labels.forEach((l, i) => expect(inside(real.features[i].geometry.coordinates[0], l.geometry.coordinates)).toBe(true));
  });
});

describe('places', () => {
  const good = {
    id: 'newlands-forest', name: 'Newlands Forest', kind: 'forest', about: 'A forest.',
    sources: [{ title: 'SANParks', url: 'https://www.sanparks.org/' }], checked: '2026-12-21', routes: ['a'], centre: [18.44, -33.97], lz: 11
  };
  const check = (...places: unknown[]) =>
    validatePlaces('cape-town', { region: 'cape-town', places } as never, new Set(['newlands-forest']), new Set(['a'])).join('\n');

  it("reads a region's places, none when it has no file", () => {
    const dir = mkdtempSync(join(tmpdir(), 'ks-pl-'));
    writeFileSync(join(dir, 'places-cape-town.json'), JSON.stringify({ region: 'cape-town', places: [good] }));
    expect(readPlaces(dir, 'cape-town').places).toHaveLength(1);
    expect(readPlaces(dir, 'overberg')).toEqual({ region: 'overberg', places: [] });
  });
  it('passes a good entry, joined by id or by OSM id', () => {
    expect(check(good)).toBe('');
    expect(check({ ...good, id: undefined, osmId: 'r2034100' })).toBe('');
  });
  it('reports an entry with no sources or no checked date', () => {
    expect(check({ ...good, sources: [] })).toMatch(/Newlands Forest: no sources/);
    expect(check({ ...good, checked: undefined })).toMatch(/Newlands Forest: no checked date/);
    expect(check({ ...good, checked: '21 Dec' })).toMatch(/Newlands Forest: no checked date/);
  });
  it('reports an entry with nowhere to fly to', () => {
    expect(check({ ...good, centre: undefined })).toMatch(/Newlands Forest: no centre/);
    expect(check({ ...good, lz: undefined })).toMatch(/Newlands Forest: no lz/);
  });
  it('reports a centre that is not [lon, lat] in South Africa, such as one written [lat, lon]', () => {
    expect(check({ ...good, centre: [-33.97, 18.44] })).toMatch(/Newlands Forest: centre -33.97,18.44 is not \[lon, lat\] in South Africa/);
    expect(check({ ...good, centre: [18.44] })).toMatch(/Newlands Forest: centre/);
    expect(check({ ...good, centre: [18.44, Number.NaN] })).toMatch(/Newlands Forest: centre/);
    expect(check({ ...good, centre: ['18.44', '-33.97'] })).toMatch(/Newlands Forest: centre/);
    expect(check({ ...good, centre: [16, -35] })).toBe('');
    expect(check({ ...good, centre: [33, -22] })).toBe('');
  });
  it('takes the centre, label zoom and bounds of our own outline from the outline', () => {
    const shapes = {
      type: 'FeatureCollection' as const,
      features: [{
        type: 'Feature' as const,
        properties: { id: 'newlands-forest', name: 'Newlands Forest', kind: 'forest', ha: 239, lz: 11 },
        geometry: { type: 'Polygon' as const, coordinates: [[[18, -34], [19, -34], [19, -33], [18, -33], [18, -34]]] }
      }]
    };
    const osm = { ...good, id: undefined, osmId: 'w1' };
    const got = locatePlaces({ region: 'cape-town', places: [{ ...good, centre: undefined, lz: undefined }, osm] } as never, shapes);
    expect(got.places[0]).toMatchObject({ centre: [18.5, -33.5], lz: 11, bounds: [18, -34, 19, -33] });
    expect(got.places[1]).toEqual(osm);
  });
  it('passes OSM aliases, and reports one shared with another entry, repeated, or not an OSM id', () => {
    const osm = { ...good, id: undefined, osmId: 'w1', name: 'Lower Tokai' };
    expect(check({ ...osm, alsoOsmIds: ['w2'] })).toBe('');
    expect(check({ ...osm, alsoOsmIds: ['w2'] }, { ...osm, osmId: 'w2', name: 'Tokai Forest' })).toMatch(/Tokai Forest: osm w2 has two entries/);
    expect(check({ ...osm, alsoOsmIds: ['w2'] }, { ...osm, osmId: 'w3', name: 'Other', alsoOsmIds: ['w2'] })).toMatch(/Other: osm w2 has two entries/);
    expect(check({ ...osm, alsoOsmIds: ['w1'] })).toMatch(/Lower Tokai: osm w1 has two entries/);
    expect(check({ ...osm, alsoOsmIds: ['tokai'] })).toMatch(/Lower Tokai: alias tokai is not an OSM id/);
    expect(check({ ...good, alsoOsmIds: ['w2'] })).toBe('');
  });
  it('reports both or neither of id and osmId', () => {
    expect(check({ ...good, osmId: 'w1' })).toMatch(/Newlands Forest: exactly one of id or osmId/);
    expect(check({ ...good, id: undefined })).toMatch(/Newlands Forest: exactly one of id or osmId/);
  });
  it('reports an id with no outline in places.geojson, and a route the index does not have', () => {
    expect(check({ ...good, id: 'orange-kloof' })).toMatch(/Newlands Forest: no outline orange-kloof in places.geojson/);
    expect(check({ ...good, routes: ['a', 'nope'] })).toMatch(/Newlands Forest: no route nope/);
  });
  it('reports no about text and a kind the map has no colour for', () => {
    expect(check({ ...good, about: '' })).toMatch(/Newlands Forest: no about/);
    expect(check({ ...good, kind: 'meadow' })).toMatch(/Newlands Forest: kind meadow/);
  });
  const gate = { name: 'Gate 1', note: 'The main entrance.', osm: 'n282876898', lon: 18.43384, lat: -33.98952 };
  it("passes a place's gates, each an OSM node with a name, a note and a point", () => {
    expect(check({ ...good, gates: [gate] })).toBe('');
    expect(check({ ...good, gates: [{ ...gate, osm: 'Gate 1' }] })).toMatch(/Newlands Forest: gate Gate 1: osm Gate 1 is not an OSM node/);
    expect(check({ ...good, gates: [{ ...gate, note: '' }] })).toMatch(/gate Gate 1: no note/);
    expect(check({ ...good, gates: [{ ...gate, lon: -33.98952, lat: 18.43384 }] })).toMatch(/gate Gate 1: not a point in South Africa/);
    expect(check({ ...good, gates: [{ ...gate, sources: ['SANParks'] }] })).toBe('');
    expect(check({ ...good, gates: [{ ...gate, sources: ['A blog'] }] })).toMatch(/gate Gate 1: source A blog is not one of the place's/);
  });
  it("cites only a gate's own sources from the place's, where it names them", () => {
    const two = [...good.sources, { title: 'Other', url: 'https://example.org/' }];
    const [lm] = gateLandmarks({ region: 'cape-town', places: [{ ...good, sources: two, gates: [{ ...gate, sources: ['Other'] }] }] } as never);
    expect(lm.sources.map((s) => s.title)).toEqual(['OpenStreetMap node 282876898', 'Other']);
  });
  it("makes each place's gate a landmark on the map: its OSM node's point, the place's note and sources", () => {
    const place = { ...good, gates: [gate] };
    expect(gateLandmarks({ region: 'cape-town', places: [place, { ...good, id: 'other' }] } as never)).toEqual([{
      name: 'Gate 1', kind: 'park-gate', lon: 18.43384, lat: -33.98952,
      text: 'The main entrance. A gate into Newlands Forest.',
      sources: [{ title: 'OpenStreetMap node 282876898', url: 'https://www.openstreetmap.org/node/282876898' }, ...good.sources],
      position: 'https://www.openstreetmap.org/node/282876898',
      checked: '2026-12-21'
    }]);
  });
  it("carries the name OSM gives a park gate, so the tiles' own point for it is not drawn twice", () => {
    const [lm] = gateLandmarks({ region: 'cape-town', places: [{ ...good, gates: [{ ...gate, osmName: 'Gate 1' }] }] } as never);
    expect(lm.osmName).toBe('Gate 1');
  });
  it('lists the gates Kirstenbosch, Silvermine and Cape of Good Hope are entered by, on their cards', () => {
    const file = readPlaces(join(process.cwd(), '../data'), 'cape-town');
    const names = (n: string) => file.places.find((p) => p.name.startsWith(n))?.gates?.map((g) => g.name);
    expect(names('Kirstenbosch')).toEqual(["Gate 1 (Visitors' Centre)", 'Gate 2 (Centre for Home Gardening)', 'Gate 3 (Rycroft Gate)']);
    expect(names('Silvermine West')).toEqual(['Silvermine Gate 1']);
    expect(names('Silvermine East')).toEqual(['Silvermine Gate 2']);
    expect(names('Cape of Good Hope')).toEqual(['Cape of Good Hope entrance gate']);
  });
  it('passes on the real Cape Town file', () => {
    const file = locatePlaces(readPlaces(join(process.cwd(), '../data'), 'cape-town'), realPlaces());
    const ids = new Set<string>(realPlaces().features.map((f: { properties: { id: string } }) => f.properties.id));
    // Routes are checked against the built index (npm run build:data); on a clone not yet built,
    // only everything else is checked, as the build itself checks routes.
    const indexPath = join(process.cwd(), 'static/data/routes-index.json');
    if (existsSync(indexPath)) {
      const routes = new Set<string>((JSON.parse(readFileSync(indexPath, 'utf-8')) as { id: string }[]).map((e) => e.id));
      expect(validatePlaces('cape-town', file, ids, routes)).toEqual([]);
    } else {
      const unrouted = { ...file, places: file.places.map((p) => ({ ...p, routes: [] })) };
      expect(validatePlaces('cape-town', unrouted, ids, new Set())).toEqual([]);
    }
  });
});

describe('withShapes', () => {
  it("data/route-shapes.json has the routes whose own write-ups say they end away from the start", () => {
    const { shapes } = JSON.parse(readFileSync('../data/route-shapes.json', 'utf-8'));
    for (const id of [
      'peninsula--simonstown--swartkops-traverse',
      // "Because it is a linear trail, you will need a vehicle at the start and another at the finish."
      'cape-country--winelands--du-toits-kloof-klein-drakenstein--rockhopper',
      // The Duiwelsgat trail to De Kelders, in pieces on the map: "It runs one way, so arrange a car at the De Kelders end."
      'osm-way-1429252759',
      'osm-way-1429252764',
      'osm-way-1429252769'
    ]) expect(shapes[id], id).toBe('one-way');
  });

  const built = () => transform(dataset([{ slug: 'x' }, { slug: 'y' }]));

  it('refuses a shape for a route that does not exist, naming it', () => {
    const { index, content } = built();
    expect(() => withShapes(index, content, { 'no-such-route': 'loop' })).toThrow(/no-such-route/);
  });

  it('refuses a value that is not a shape, naming the route', () => {
    const { index, content } = built();
    expect(() => withShapes(index, content, { [index[0].id]: 'circle' })).toThrow(index[0].id);
  });

  it('writes the listed shape on the index and the content, and nothing on the rest', () => {
    const { index, content } = built();
    withShapes(index, content, { [index[0].id]: 'one-way' });
    expect(index[0].shape).toBe('one-way');
    expect(content[0].shape).toBe('one-way');
    expect('shape' in index[1]).toBe(false);
    expect('shape' in content[1]).toBe(false);
  });

  describe('a walk there and back', () => {
    const LINE = { distanceM: 2000, ascentM: 100, descentM: 10 };
    const far = [{ properties: { routeId: '', segmentId: 'm', role: 'main' }, geometry: { coordinates: [[18, -34], [18, -33.98]] } }];
    const set = (over: object = {}, why: Record<string, string> | null = null, lines = far) => {
      const { index, content } = built();
      const id = index[0].id;
      Object.assign(content[0], { lineStats: LINE }, over);
      withShapes(index, content, { [id]: 'out-and-back' }, why ?? { [id]: 'It says so.' }, lines.map((l) => ({ ...l, properties: { ...l.properties, routeId: id } })));
      withDistance(index, content);
      return { index, content };
    };
    it('counts the line twice on the index, and leaves what the line measures alone', () => {
      const { index, content } = set();
      expect(index[0]).toMatchObject({ shape: 'out-and-back', distanceM: 4000 });
      expect(content[0].lineStats).toEqual(LINE);
    });
    it('is refused without its reason, or with a reason for a route that is not one', () => {
      expect(() => set({}, {})).toThrow(/no reason/);
      const { index, content } = built();
      expect(() => withShapes(index, content, { [index[0].id]: 'loop' }, { [index[0].id]: 'x' })).toThrow(/reason/);
    });
    it('is refused where twice the line is not the walk', () => {
      expect(() => set({ lineStats: null })).toThrow(/no line/);
      expect(() => set({ lineStats: { ...LINE, pieces: 'apart' } })).toThrow(/pieces/);
      expect(() => set({ segments: [{ segmentId: 'a', role: 'exit', name: null, note: null }] })).toThrow(/way out of its own/);
      // The line comes back to its start: it is the whole walk already.
      expect(() => set({}, null, [{ ...far[0], geometry: { coordinates: [[18, -34], [18, -33.98], [18, -34]] } }])).toThrow(/comes back/);
    });
    it('is what data/route-shapes.json gives a reason for, route by route', () => {
      const { shapes, because } = JSON.parse(readFileSync('../data/route-shapes.json', 'utf-8'));
      const there = Object.keys(shapes).filter((id) => shapes[id] === 'out-and-back');
      expect(there.length).toBeGreaterThan(40);
      expect(Object.keys(because).sort()).toEqual(there.sort());
    });
  });
});

describe('withDistance', () => {
  it("puts a drawn line's length on the index, and nothing on a route with no line or on a multi-day hike", () => {
    const { index, content } = transform(dataset([{ slug: 'x' }, { slug: 'y' }, { slug: 'z' }]));
    content[0].lineStats = { distanceM: 3412.6, ascentM: 200 };
    content[1].lineStats = null;
    content[2].lineStats = { distanceM: 24500, ascentM: null };
    (index[2] as RouteIndexEntry).multiDay = { hike: 'h', days: 2, distanceM: 24500, ascentM: 10, sleeps: 1, basis: 'walked', walked: null, publishedDistancesM: null, sleepKind: 'hut', closure: null };
    withDistance(index, content);
    expect(index[0].distanceM).toBe(3413);
    expect('distanceM' in index[1]).toBe(false);
    expect('distanceM' in index[2]).toBe(false);
  });
  it('says on the index how a line drawn in pieces lies', () => {
    const { index, content } = transform(dataset([{ slug: 'x' }, { slug: 'y' }]));
    content[0].lineStats = { distanceM: 3507, ascentM: 60, pieces: 'apart' };
    content[1].lineStats = { distanceM: 900, ascentM: 60 };
    withDistance(index, content);
    expect(index[0]).toMatchObject({ distanceM: 3507, pieces: 'apart' });
    expect('pieces' in index[1]).toBe(false);
  });
  it('files a route by its published length where its line cannot give the walk', () => {
    const { index, content } = transform(dataset([{ slug: 'x' }]));
    content[0].lineStats = { distanceM: 8440, ascentM: 60, pieces: 'apart' };
    withPublishedLengths(content, { [content[0].id]: { km: 17, by: 'SANParks', url: 'https://example.org', checked: '2026-12-25', why: 'Gaps.' } });
    withDistance(index, content);
    expect(content[0].publishedLength).toEqual({ distanceM: 17000, by: 'SANParks', url: 'https://example.org' });
    expect(index[0].distanceM).toBe(17000);
    expect('pieces' in index[0]).toBe(false);
  });
  it('refuses a published length for a route that is gone, or whose line is whole', () => {
    const { content } = transform(dataset([{ slug: 'x' }]));
    content[0].lineStats = { distanceM: 8440, ascentM: 60 };
    const record = { km: 17, by: 'SANParks', url: 'https://example.org', checked: '2026-12-25', why: 'Gaps.' };
    expect(() => withPublishedLengths(content, { nowhere: record })).toThrow('does not exist: nowhere');
    expect(() => withPublishedLengths(content, { [content[0].id]: record })).toThrow('stale');
  });
});

describe('withBasis', () => {
  it("puts the basis of the app's own routes' lines on the index, and nothing on a guide's or OpenStreetMap's", () => {
    const { index, content } = transform(dataset([{ slug: 'x' }, { slug: 'y' }, { slug: 'z' }]));
    const trail = (basis: string) => ({ osmRelation: null, difficulty: null, basis, descentM: null, legs: [], sourceText: null, notes: [], links: [], lineFromOsm: false });
    for (const list of [index, content]) { list[0].source = 'kaapspoor'; list[1].source = 'kaapspoor'; list[2].source = 'openstreetmap'; }
    content[0].trail = trail('osm');
    content[1].trail = trail('mixed');
    content[2].trail = trail('osm');
    withBasis(index, content);
    expect(index.map((e) => e.basis)).toEqual(['osm', 'mixed', undefined]);
    expect('basis' in index[2]).toBe(false);
  });
});

describe('route exposure', () => {
  const entry = { se: true, note: 'exposed on the ridge', sources: [{ title: 't', url: 'u' }], checked: '2026-12-22' };

  it('writes the winds and the note onto a listed route, and nothing on the others', () => {
    const { content } = transform(raw);
    withExposure(content, { 'tm--aw--kasteelspoort': entry });
    expect(content[0].exposure).toEqual({ se: true, note: 'exposed on the ridge' });
    expect('exposure' in content[1]).toBe(false);
  });
  it('refuses an id that is no route', () => {
    expect(() => withExposure(transform(raw).content, { 'tm--aw--gone': entry })).toThrow('tm--aw--gone');
  });
  it('has a wind, a note, sources and a check date on every committed entry', () => {
    const { exposure } = JSON.parse(readFileSync(join(__dirname, '../../data/route-exposure.json'), 'utf-8'));
    const entries = Object.values(exposure) as (typeof entry & { nw?: boolean })[];
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      expect(e.se || e.nw).toBe(true);
      expect(e.note).toMatch(/^[a-z].*[^.]$/);
      expect(e.sources.length).toBeGreaterThan(0);
      expect(e.sources.every((s) => s.title && s.url.startsWith('https://'))).toBe(true);
      expect(e.checked).toMatch(/^\d{4}-\d\d-\d\d$/);
    }
  });
});

describe('trailheads', () => {
  const entry = {
    id: 'neck', name: 'Constantia Nek', lon: 18.40548, lat: -34.01143, routes: ['tm--aw--kasteelspoort'],
    safety: [{ text: 't', date: '2018-10-16', by: 'b' }],
    sources: [{ title: 't', url: 'https://example.org/' }], checked: '2026-12-22'
  };
  const check = (...trailheads: object[]) => validateTrailheads(
    'cape-town', { region: 'cape-town', trailheads: trailheads as never }, new Set(['tm--aw--kasteelspoort']), new Set(['r1']));

  it('accepts a good entry', () => {
    expect(check(entry, { ...entry, id: 'b', placeId: 'r1' })).toEqual([]);
  });
  it('rejects an unknown route or place, a repeated id, a bad point, source or warning', () => {
    expect(check({ ...entry, routes: ['tm--aw--gone'] })[0]).toContain('tm--aw--gone');
    expect(check({ ...entry, placeId: 'r9' })[0]).toContain('r9');
    expect(check(entry, entry)[0]).toContain('two entries');
    expect(check({ ...entry, lon: -34, lat: 18 })[0]).toContain('not a point');
    expect(check({ ...entry, sources: [] })[0]).toContain('no sources');
    expect(check({ ...entry, sources: [{ title: 't', url: 'https://www.alltrails.com/x' }] })[0]).toContain('not allowed');
    expect(check({ ...entry, checked: 'today' })[0]).toContain('checked');
    expect(check({ ...entry, safety: [{ text: 't', date: '2018', by: '' }] })).toHaveLength(2);
  });
  it("gives each route the ids of its trailheads", () => {
    const { content } = transform(raw);
    withTrailheads(content, [entry as never]);
    expect(content[0].trailheads).toEqual(['neck']);
    expect(content[1].trailheads).toEqual([]);
  });
  it('has every committed Cape Town entry checked and placed', () => {
    const file = readTrailheads(join(__dirname, '../../data'), 'cape-town');
    expect(file.trailheads.length).toBeGreaterThanOrEqual(8);
    expect(readTrailheads(join(__dirname, '../../data'), 'nowhere').trailheads).toEqual([]);
  });
});

describe('withMapSummaries', () => {
  const content = () => [{ id: 'a', hasLine: true }, { id: 'b', hasLine: true }, { id: 'bare', hasLine: false }, { id: 'days', hasLine: true, multiDay: {} }] as unknown as import('../src/lib/data/types').RouteContent[];
  it('puts each summary, with its basis, on its route', () => {
    const c = content();
    withMapSummaries(c, [{ region: 'r', basis: 'From the map.', summaries: { a: 'A loop.' } }]);
    expect(c[0].mapSummary).toEqual({ text: 'A loop.', basis: 'From the map.' });
    expect(c[1].mapSummary).toBeUndefined();
  });
  it('fails on a summary left over from a route that lost its line or became a multi-day hike', () => {
    for (const id of ['bare', 'days']) {
      expect(() => withMapSummaries(content(), [{ region: 'r', basis: 'x', summaries: { [id]: 'A loop.' } }])).toThrow(new RegExp(id));
    }
  });
  it('fails on a route that does not exist', () => {
    expect(() => withMapSummaries(content(), [{ region: 'r', basis: 'x', summaries: { z: 'A loop.' } }])).toThrow(/r.*z/);
  });
});
