// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { applySplits, type RouteSplits } from './route-splits';
import { transform, type RawDataset, type RouteLines } from './transform';

const rd = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf-8'));
const real = (rd('../../data/routes.json') as RawDataset).routes.find((r) => r.slug === 'skeleton-gorge')!;
const raw: RawDataset = { routes: [real] };
const splits = rd('../../data/route-splits.json') as RouteSplits;

describe('applySplits', () => {
  const [skeleton, nursery, ...rest] = applySplits(raw, splits).routes;

  it('makes two routes on the same page and area', () => {
    expect(rest).toEqual([]);
    expect([skeleton.slug, nursery.slug]).toEqual(['skeleton-gorge', 'nursery-ravine']);
    expect([skeleton.title, nursery.title]).toEqual(['Skeleton Gorge', 'Nursery Ravine']);
    expect(nursery.area).toEqual(skeleton.area);
    expect(nursery.url).toBe(skeleton.url);
  });

  it('gives each part only its own prose', () => {
    expect(skeleton.description).toContain('Smuts track');
    expect(skeleton.description).not.toContain('ladder at the top which some dogs');
    expect(nursery.description).toContain('ladder at the top which some dogs');
    expect(nursery.description).not.toContain('Smuts track');
    expect(Object.keys(nursery.sections)).toEqual(['Location', 'Overview', 'Nursery Ravine', 'Route Description']);
    expect(nursery.sections['Nursery Ravine']).not.toContain('Skeleton Gorge and Smuts Track:');
  });

  it('keeps the stats and grade on both', () => {
    for (const r of [skeleton, nursery]) {
      expect(r.stats['Height gain']).toBe('580m : from 160m to 740m');
      expect(r.grade).toMatch(/^1 \*\*/);
    }
  });

  it('takes a grade of its own when the split names one', () => {
    const own = structuredClone(splits);
    own.splits[0].into[1].grade = '2';
    expect(applySplits(raw, own).routes.map((r) => r.grade)).toEqual([real.grade, '2']);
  });

  it('leaves a dataset without the page unchanged', () => {
    const other: RawDataset = { routes: [{ ...real, slug: 'elsewhere' }] };
    expect(applySplits(other, splits)).toEqual(other);
  });

  it('throws, naming a section the page does not have', () => {
    const bad = structuredClone(splits);
    bad.splits[0].into[0].sections.push('Smuts Hut');
    expect(() => applySplits(raw, bad)).toThrow(/Smuts Hut/);
  });
});

describe('the drawn lines after the split', () => {
  const lines = rd('../../data/route-lines.geojson') as RouteLines;
  const { index, content } = transform(applySplits(raw, splits), {}, [], lines);
  const skeleton = 'table-mountain--newlands-east--skeleton-gorge';
  const nursery = 'table-mountain--newlands-east--nursery-ravine';

  it('leaves Skeleton Gorge one main segment of its own', () => {
    const mains = content.find((c) => c.id === skeleton)!.segments.filter((s) => s.role === 'main');
    expect(mains.map((s) => s.name)).toEqual(['Skeleton Gorge']);
  });

  it('gives Nursery Ravine its line', () => {
    expect(index.find((e) => e.id === nursery)?.hasLine).toBe(true);
    expect(content.find((c) => c.id === nursery)!.segments.map((s) => s.segmentId)).toEqual([`${nursery}/main/nursery-ravine`]);
  });
});
