import { describe, it, expect } from 'vitest';
import { entry } from '../components/area-fixtures.test-helpers';
import type { RouteIndexEntry } from './types';
import type { Landmark } from '$lib/map/landmarks';
import {
  FULL_LENGTH,
  FULL_RANGE,
  LENGTH_BANDS,
  DAY_HIKE_GROUPS,
  dayHikeGroup,
  PURPOSES,
  homeHref,
  inLength,
  mayBeInLength,
  isDayHike,
  isScramble,
  purposeCount,
  purposeElsewhere,
  purposeFromUrl,
  purposeRows,
  stepUp,
  toggleGrade,
  toggleLength
} from './purposes';

function r(
  id: string,
  grade: string | null,
  source: RouteIndexEntry['source'] = 'mountain-meanders',
  title = id
): RouteIndexEntry {
  // A grade given here is the guide's own label, as the crawl records it.
  return entry(id, [], { grade, gradeSource: grade === null ? null : 'label', graded: grade !== null, source, title });
}

describe('the address', () => {
  const at = (q: string) => purposeFromUrl(new URL(`https://x.test/${q}`));
  it('reads no purpose as Everything with the full range', () =>
    expect(at('')).toEqual({ id: null, grades: { lo: 1, hi: 5 } }));
  it('reads a purpose and its grades', () =>
    expect(at('?for=scrambles&grades=2-4')).toEqual({ id: 'scrambles', grades: { lo: 2, hi: 4 } }));
  it('reads a single grade', () =>
    expect(at('?for=scrambles&grades=3').grades).toEqual({ lo: 3, hi: 3 }));
  it.each(['?for=nonsense', '?for=', '?for=SCRAMBLES'])('%s is Everything', (q) => expect(at(q).id).toBeNull());
  it.each(['?for=scrambles', '?for=scrambles&grades=abc', '?for=scrambles&grades=9-1', '?for=scrambles&grades=0-3', '?for=scrambles&grades=4-2'])(
    '%s falls back to the full range', (q) => expect(at(q)).toEqual({ id: 'scrambles', grades: { lo: 1, hi: 5 } }));

  it('writes only what is not the default, area first', () => {
    const none = { id: null, grades: FULL_RANGE };
    expect(homeHref('', { area: null, purpose: none })).toBe('/');
    expect(homeHref('/KaapSpoor', { area: 'table-mountain--lions-head', purpose: none })).toBe('/KaapSpoor/?area=table-mountain--lions-head');
    expect(homeHref('', { area: null, purpose: { id: 'scrambles', grades: FULL_RANGE } })).toBe('/?for=scrambles');
    expect(homeHref('', { area: 'table-mountain--lions-head', purpose: { id: 'scrambles', grades: { lo: 2, hi: 4 } } }))
      .toBe('/?area=table-mountain--lions-head&for=scrambles&grades=2-4');
    expect(homeHref('', { area: null, purpose: { id: 'scrambles', grades: { lo: 3, hi: 3 } } })).toBe('/?for=scrambles&grades=3');
  });
  it('round-trips', () => {
    const p = { id: 'scrambles' as const, grades: { lo: 2, hi: 3 } };
    expect(purposeFromUrl(new URL('https://x.test' + homeHref('', { area: null, purpose: p })))).toEqual(p);
  });
});

describe('scrambles', () => {
  it('counts a ranged grade when the ranges overlap', () => {
    expect(isScramble(r('a', '3-4'), { lo: 4, hi: 4 })).toBe(true);
    expect(isScramble(r('a', '3-4'), { lo: 3, hi: 3 })).toBe(true);
    expect(isScramble(r('a', '3-4'), { lo: 1, hi: 2 })).toBe(false);
    expect(isScramble(r('a', '3-4'), { lo: 5, hi: 5 })).toBe(false);
  });
  it('never counts a route with no scramble grade, whatever OSM says of it', () => {
    const osm = { ...r('a', null, 'openstreetmap'), difficulty: 'Demanding alpine hiking (SAC T5)' };
    expect(isScramble(osm, FULL_RANGE)).toBe(false);
    expect(isScramble(r('a', 'B'), FULL_RANGE)).toBe(false);
  });
  it('lists easiest first, a range by its low end then its high end, then by title', () => {
    const rows = purposeRows(
      [r('d', '3'), r('c', '1/2', undefined, 'Zebra'), r('b', '1', undefined, 'Yak'), r('a', '1', undefined, 'Ant'), r('x', null)],
      { id: 'scrambles', grades: FULL_RANGE });
    expect(rows.map((e) => e.id)).toEqual(['a', 'b', 'c', 'd']);
  });
  it("lists the paths only OSM grades as scrambles after the guide's, whatever the grade range, easiest first", () => {
    const osm = (id: string, difficulty: string | null) => ({ ...r(id, null, 'openstreetmap'), difficulty });
    const rows = purposeRows(
      [osm('t5', 'Demanding alpine hiking (SAC T5)'), osm('t2', 'Mountain hiking (SAC T2)'), osm('t3', 'Demanding mountain hiking (SAC T3)'), osm('none', null), r('g', '4'), r('easy', '1')],
      { id: 'scrambles', grades: { lo: 1, hi: 1 } });
    expect(rows.map((e) => e.id)).toEqual(['easy', 't3', 't5']);
    // With none of the guide's, OSM's grade alone offers no Scrambles.
    expect(purposeCount([osm('t5', 'Demanding alpine hiking (SAC T5)')], 'scrambles')).toBe(0);
  });
  it('with no purpose, returns the entries as they came', () => {
    const es = [r('b', '3'), r('a', null)];
    expect(purposeRows(es, { id: null, grades: FULL_RANGE })).toBe(es);
  });
  it('counts over the full range', () =>
    expect(purposeCount([r('a', '1'), r('b', null), r('c', '4/5')], 'scrambles')).toBe(2));
});

describe('toggleGrade', () => {
  it('a grade outside the range stretches it', () => {
    expect(toggleGrade({ lo: 2, hi: 3 }, 5)).toEqual({ lo: 2, hi: 5 });
    expect(toggleGrade({ lo: 3, hi: 4 }, 1)).toEqual({ lo: 1, hi: 4 });
  });
  it('an end grade pulls that end in', () => {
    expect(toggleGrade({ lo: 2, hi: 4 }, 2)).toEqual({ lo: 3, hi: 4 });
    expect(toggleGrade({ lo: 2, hi: 4 }, 4)).toEqual({ lo: 2, hi: 3 });
  });
  it('a grade inside the range becomes the whole range', () =>
    expect(toggleGrade({ lo: 1, hi: 5 }, 3)).toEqual({ lo: 3, hi: 3 }));
  it('the only grade left cannot be turned off', () =>
    expect(toggleGrade({ lo: 3, hi: 3 }, 3)).toEqual({ lo: 3, hi: 3 }));
  it.each([0, 6, -1, 2.5, NaN])('ignores %s, which is no grade', (g) =>
    expect(toggleGrade({ lo: 2, hi: 3 }, g)).toEqual({ lo: 2, hi: 3 }));
});

describe('purposeElsewhere', () => {
  const region = (id: string, entries: RouteIndexEntry[]) => ({ id, label: id.toUpperCase(), entries });
  it('offers nothing when no other region has a match', () =>
    expect(purposeElsewhere([region('here', []), region('there', [r('a', null)])], 'here').scrambles).toBeUndefined());
  it('offers the one other region with matches, and how many', () =>
    expect(purposeElsewhere([region('here', []), region('there', [r('a', '2'), r('b', '3'), r('c', null)])], 'here').scrambles)
      .toEqual({ regionId: 'there', regionName: 'THERE', count: 2 }));
  it('never offers the open region, even with the most', () =>
    expect(purposeElsewhere([region('here', [r('a', '1'), r('b', '2'), r('c', '3')]), region('there', [r('d', '4')])], 'here').scrambles)
      .toEqual({ regionId: 'there', regionName: 'THERE', count: 1 }));
  it('of several, offers the one with the most', () =>
    expect(purposeElsewhere([region('here', []), region('a', [r('x', '1')]), region('b', [r('y', '1'), r('z', '2')])], 'here').scrambles?.regionId)
      .toBe('b'));
});

describe('stepUp', () => {
  it('is one grade above the hardest route done', () =>
    expect(stepUp([r('a', '2'), r('b', '3-4'), r('c', null)])).toEqual({ lo: 5, hi: 5 }));
  it('is nothing with nothing graded done, or when the hardest is already 5', () => {
    expect(stepUp([])).toBeNull();
    expect(stepUp([r('a', null)])).toBeNull();
    expect(stepUp([r('a', '5')])).toBeNull();
  });
});

describe('explore', () => {
  const lm = (name: string, kind: string): Landmark => ({ name, kind, lon: 0, lat: 0, text: 'x', sources: [] });
  const at = (q: string) => purposeFromUrl(new URL(`https://x.test/${q}`));

  it('is a purpose in the address, with no kinds hidden by default', () =>
    expect(at('?for=explore')).toEqual({ id: 'explore', grades: FULL_RANGE, hidden: [] }));
  it('reads the kinds turned off, sorted and once each', () =>
    expect(at('?for=explore&hide=peak,cave,peak').hidden).toEqual(['cave', 'peak']));
  it.each(['?for=explore&hide=', '?for=explore&hide=,,', '?for=explore&hide=PEAK;drop%20table', '?for=explore&hide=1,2'])(
    '%s hides nothing it cannot name', (q) => expect(at(q).hidden).toEqual([]));
  it('ignores grades under Explore and a hide under Scrambles', () => {
    expect(at('?for=explore&grades=2-3').grades).toEqual(FULL_RANGE);
    expect(at('?for=scrambles&hide=cave')).toEqual({ id: 'scrambles', grades: FULL_RANGE });
  });
  it('writes the kinds hidden after the purpose, and nothing when none are', () => {
    expect(homeHref('', { area: null, purpose: { id: 'explore', grades: FULL_RANGE, hidden: [] } })).toBe('/?for=explore');
    expect(homeHref('', { area: 'a', purpose: { id: 'explore', grades: FULL_RANGE, hidden: ['cave', 'peak'] } }))
      .toBe('/?area=a&for=explore&hide=cave%2Cpeak');
  });
  it('round-trips', () => {
    const p = { id: 'explore' as const, grades: FULL_RANGE, hidden: ['history'] };
    expect(purposeFromUrl(new URL('https://x.test' + homeHref('', { area: null, purpose: p })))).toEqual(p);
  });
  it('lists no routes, so the map pins none', () =>
    expect(purposeRows([r('a', '2'), r('b', null)], { id: 'explore', grades: FULL_RANGE })).toEqual([]));
  it('counts the write-ups, and only them', () => {
    expect(purposeCount([r('a', '2')], 'explore', [lm('A', 'cave'), lm('B', 'hut')])).toBe(2);
    expect(purposeCount([r('a', '2')], 'explore')).toBe(0);
    expect(purposeCount([r('a', '2')], 'scrambles', [lm('A', 'cave')])).toBe(1);
  });
  it('lists the places of the kinds not hidden', () => {
    const def = PURPOSES.find((p) => p.id === 'explore')!;
    const list = [lm('A', 'cave'), lm('B', 'hut'), lm('C', 'cave')];
    expect(def.places(list, { id: 'explore', grades: FULL_RANGE, hidden: ['cave'] }).map((p) => p.name)).toEqual(['B']);
    expect(def.places(list, { id: 'explore', grades: FULL_RANGE }).map((p) => p.name)).toEqual(['A', 'B', 'C']);
  });
  it('offers the region with the most write-ups when the open one has none', () => {
    const region = (id: string, places: Landmark[]) => ({ id, label: id.toUpperCase(), entries: [], places });
    expect(purposeElsewhere([region('here', []), region('a', [lm('x', 'cave')]), region('b', [lm('y', 'hut'), lm('z', 'cave')])], 'here'))
      .toEqual({ explore: { regionId: 'b', regionName: 'B', count: 2 } });
  });
  it('says what it has nothing of, and why', () => {
    const def = PURPOSES.find((p) => p.id === 'explore')!;
    expect(def.empty('Cape Town', { id: 'explore', grades: FULL_RANGE })).toBe('No places with a write-up in Cape Town.');
    expect(def.empty('Cape Town', { id: 'explore', grades: FULL_RANGE, hidden: ['cave'] })).toBe('No places of the kinds chosen in Cape Town.');
    const scr = PURPOSES.find((p) => p.id === 'scrambles')!;
    expect(scr.empty("Lion's Head", { id: 'scrambles', grades: FULL_RANGE })).toBe("No scrambles at this grade in Lion's Head.");
  });
});

describe('multi-day hikes', () => {
  const md = (id: string, title = id): RouteIndexEntry => ({
    ...r(id, null, 'kaapspoor', title),
    multiDay: { hike: id, days: 2, distanceM: 1000, ascentM: 10, sleeps: 1, basis: 'walked', walked: null, publishedDistancesM: null, sleepKind: 'hut', closure: null }
  });
  const at = (q: string) => purposeFromUrl(new URL(`https://x.test/${q}`));
  const def = PURPOSES.find((p) => p.id === 'multi-day')!;

  it('comes after Day hikes in the picker, ahead of the other two', () =>
    expect(PURPOSES.map((p) => p.id)).toEqual(['day-hikes', 'multi-day', 'scrambles', 'explore']));
  it('is named and described as the design sketches it', () =>
    expect([def.label, def.blurb]).toEqual(['Multi-day hikes', 'Hut-to-hut and overnight routes']));
  it('is a purpose in the address, with nothing else to it', () => {
    expect(at('?for=multi-day')).toEqual({ id: 'multi-day', grades: FULL_RANGE });
    expect(at('?for=multi-day&grades=2&hide=cave')).toEqual({ id: 'multi-day', grades: FULL_RANGE });
    expect(homeHref('', { area: null, purpose: { id: 'multi-day', grades: FULL_RANGE } })).toBe('/?for=multi-day');
  });
  it('lists exactly the routes that are multi-day hikes, by title', () => {
    const rows = purposeRows([r('a', '2'), md('z', 'Zebra traverse'), md('b', 'Arangieskop')], { id: 'multi-day', grades: FULL_RANGE });
    expect(rows.map((e) => e.id)).toEqual(['b', 'z']);
  });
  it('counts its hikes, and no places', () => {
    const lm: Landmark = { name: 'Hut', kind: 'hut', lon: 0, lat: 0, text: 'x', sources: [] };
    expect(purposeCount([r('a', '2'), md('b')], 'multi-day', [lm])).toBe(1);
    expect(def.listsPlaces).toBe(false);
  });
  it('offers the region that has hikes when the open one has none', () => {
    const region = (id: string, entries: RouteIndexEntry[]) => ({ id, label: id === 'hex' ? 'Hex River' : 'Cape Town', entries });
    expect(purposeElsewhere([region('ct', [r('a', '2')]), region('hex', [md('h1'), md('h2')])], 'ct')['multi-day'])
      .toEqual({ regionId: 'hex', regionName: 'Hex River', count: 2 });
  });
  it('says there are none yet', () =>
    expect(def.empty('Cape Town', { id: 'multi-day', grades: FULL_RANGE })).toBe('No multi-day hikes in Cape Town yet.'));
  it('keeps the places to sleep, water, passes, peaks and named places on the map at full strength, and quiets the rest', () => {
    expect(def.landmarks).toEqual({ keep: ['hut', 'shelter', 'camp', 'water', 'pass', 'peak', 'place'] });
    expect(PURPOSES.find((p) => p.id === 'explore')!.landmarks).toEqual({ keep: [] });
    expect(PURPOSES.find((p) => p.id === 'scrambles')!.landmarks).toBeNull();
  });
});

describe('day hikes', () => {
  const md = (id: string): RouteIndexEntry => ({
    ...r(id, null, 'kaapspoor'),
    multiDay: { hike: id, days: 2, distanceM: 1000, ascentM: 10, sleeps: 1, basis: 'walked', walked: null, publishedDistancesM: null, sleepKind: 'hut', closure: null }
  });
  /** A route with a line of `m` metres (none when undefined). */
  const long = (id: string, m: number | undefined, source: RouteIndexEntry['source'] = 'openstreetmap', title = id): RouteIndexEntry =>
    entry(id, [], { source, title, hasLine: m !== undefined, ...(m === undefined ? {} : { distanceM: m }) });
  const at = (q: string) => purposeFromUrl(new URL(`https://x.test/${q}`));
  const def = PURPOSES.find((p) => p.id === 'day-hikes')!;
  const all = { id: 'day-hikes' as const, grades: FULL_RANGE, lengths: FULL_LENGTH };
  const ids = (rows: RouteIndexEntry[]) => rows.map((e) => e.id);

  it('is first in the picker: it is what most people come for', () => expect(PURPOSES[0].id).toBe('day-hikes'));
  it('is named, and described in one line', () =>
    expect([def.label, def.blurb]).toEqual(['Day hikes', 'Walks and paths for a day out, by how far you want']));

  const osm = (id: string, difficulty: string | null, m: number | undefined = 3000, title = id): RouteIndexEntry =>
    ({ ...long(id, m, 'openstreetmap', title), difficulty });
  const prose = (id: string, grade: string): RouteIndexEntry => ({ ...r(id, grade), gradeSource: 'prose' });

  describe('which routes', () => {
    it.each(['1', '1*: Quick & easy but not spectacular.', '1 **'])('a guide graded %s throughout is an ordinary path, among the written guides', (g) =>
      expect(dayHikeGroup(r('a', g))).toBe('guides'));
    it('a guide graded 0 ("if kept to the jeep track") is listed with the grade-1 guides', () =>
      expect(dayHikeGroup(r('a', '0*: If kept to the jeep track 1**: Direct footpath'))).toBe('guides'));
    it.each(['1/2', '1-2', '2', '3', '3-4', '5 ***'])('a route whose grade reaches 2 or more (%s) is only a scramble', (g) =>
      expect(isDayHike(r('a', g))).toBe(false));
    it('a climbing letter grade is not, from a label or from prose', () => {
      expect(isDayHike(r('a', 'B'))).toBe(false);
      expect(isDayHike(prose('a', 'B'))).toBe(false);
    });
    it('a multi-day hike never is', () => expect(isDayHike(md('a'))).toBe(false));
    it('a grade-1 path is still a scramble at grade 1', () => {
      const es = [r('a', '1')];
      expect(ids(purposeRows(es, all))).toEqual(['a']);
      expect(ids(purposeRows(es, { id: 'scrambles', grades: { lo: 1, hi: 1 } }))).toEqual(['a']);
    });

    it("a guide the crawl has no grade for is a day hike, but in a group of its own: nobody knows how hard it is", () => {
      expect(dayHikeGroup(r('a', null))).toBe('ungraded');
      expect(dayHikeGroup(r('a', 'No Stars'))).toBe('ungraded');
    });
    it('a grade read out of the guide\'s prose is no grade the guide gave: 1 is ungraded, 2 and up stay scrambles', () => {
      expect(dayHikeGroup(prose('a', '1'))).toBe('ungraded');
      expect(dayHikeGroup(prose('a', '2'))).toBeNull();
      expect(dayHikeGroup(prose('a', '3'))).toBeNull();
    });
    it("one of the app's own routes is a day hike only when its whole line is on a mapped path", () => {
      const own = (basis?: string): RouteIndexEntry => ({ ...long('a', 4800, 'kaapspoor'), ...(basis ? { basis } : {}) });
      expect(dayHikeGroup(own('osm'))).toBe('guides');
      // A guessed leg, a part guessed or walked, a walked line with no path under it, or nothing known.
      for (const basis of ['approximate', 'mixed', 'track', undefined]) expect(dayHikeGroup(own(basis)), String(basis)).toBeNull();
    });
    it("the basis of a line is the app's own routes' matter: a guide's or a mapped path's is not asked", () => {
      expect(dayHikeGroup({ ...r('a', '1'), basis: 'approximate' })).toBe('guides');
      expect(dayHikeGroup(osm('a', null))).toBe('paths');
    });

    it.each([null, 'Hiking (SAC T1)', 'Mountain hiking (SAC T2)'])('a mapped path rated %s is a day hike', (d) =>
      expect(dayHikeGroup(osm('a', d))).toBe('paths'));
    it.each(['Demanding mountain hiking (SAC T3)', 'Alpine hiking (SAC T4)', 'Demanding alpine hiking (SAC T5)', 'Difficult alpine hiking (SAC T6)'])(
      'a mapped path rated "%s" is not, and is no scramble either', (d) => {
        expect(isDayHike(osm('a', d))).toBe(false);
        expect(isScramble(osm('a', d), FULL_RANGE)).toBe(false);
        expect(purposeRows([osm('a', d)], { id: null, grades: FULL_RANGE })).toHaveLength(1);
      });
    it("OpenStreetMap's rating of a guide's route changes nothing: the guide's grade decides", () => {
      expect(dayHikeGroup({ ...r('a', '1'), difficulty: 'Demanding mountain hiking (SAC T3)' })).toBe('guides');
      expect(dayHikeGroup({ ...r('a', null), difficulty: 'Alpine hiking (SAC T4)' })).toBe('ungraded');
    });

    it('a line longer than 25 km is no day hike, whoever drew it', () => {
      expect(isDayHike(osm('a', null, 25000))).toBe(true);
      expect(isDayHike(osm('a', null, 25001))).toBe(false);
      expect(isDayHike(long('a', 54105, 'mountain-meanders'))).toBe(false);
      expect(isDayHike({ ...long('a', 31906, 'kaapspoor'), basis: 'osm' })).toBe(false);
    });
    it('a route with no measured length is not ruled out by length', () => expect(isDayHike(r('a', '1'))).toBe(true));
  });

  describe('the order', () => {
    it('names its three groups in the order they are listed, the ungraded guides last with a line of advice', () => {
      expect(DAY_HIKE_GROUPS.map((g) => [g.id, g.label])).toEqual([
        ['guides', 'Written guides'], ['paths', 'Mapped paths'], ['ungraded', 'Guides with no grade']
      ]);
      expect(DAY_HIKE_GROUPS.map((g) => g.note ?? null)).toEqual([
        null, null, 'The guide gives these no grade, so how hard they are is not known. Read the guide before choosing one.'
      ]);
    });
    it('puts written guides first, then mapped paths, then the guides with no grade', () => {
      const rows = purposeRows([
        r('none', null, 'mountain-meanders', 'Aardvark ridge'),
        osm('osm', null, 900, 'Bee path'),
        r('mm', '1', 'mountain-meanders', 'Zebra walk'),
        { ...r('own', null, 'kaapspoor', 'Yak leg'), basis: 'osm' }
      ], all);
      expect(ids(rows)).toEqual(['own', 'mm', 'osm', 'none']);
    });
    it('among guides, those drawn on the map first, then by name', () => {
      const rows = purposeRows([
        r('b', '1', 'mountain-meanders', 'Ant ridge'),
        { ...long('d', 3000, 'mountain-meanders', 'Zebra kloof'), grade: '1', gradeSource: 'label' as const },
        { ...long('c', 4000, 'kaapspoor', 'Buck path'), basis: 'osm' },
        r('a', '1', 'mountain-meanders', 'Aloe walk')
      ], all);
      expect(ids(rows)).toEqual(['c', 'd', 'a', 'b']);
    });
    it('among the guides with no grade too', () => {
      const rows = purposeRows([r('b', null, undefined, 'Ant ridge'), long('d', 3000, 'mountain-meanders', 'Zebra kloof'), r('a', null, undefined, 'Aloe walk')], all);
      expect(ids(rows)).toEqual(['d', 'a', 'b']);
    });
    it('paths by name', () =>
      expect(ids(purposeRows([long('b', 500, 'openstreetmap', 'Pipe Track'), long('a', 9000, 'openstreetmap', 'Contour Path')], all))).toEqual(['a', 'b']));
    it('leaves out scrambles and multi-day hikes', () =>
      expect(ids(purposeRows([r('s', '3'), md('m'), r('h', '1')], all))).toEqual(['h']));
  });

  describe('the length', () => {
    it('has four bands, at 2, 5 and 10 km', () =>
      expect(LENGTH_BANDS.map((b) => b.label)).toEqual(['Under 2 km', '2–5 km', '5–10 km', 'Over 10 km']));
    it.each([
      [0, 1], [1999, 1], [2000, 2], [4999, 2], [5000, 3], [9999, 3], [10000, 4], [54100, 4]
    ])('a line of %i m is in band %i only', (m, band) => {
      for (const b of [1, 2, 3, 4]) expect(inLength(long('a', m), { lo: b, hi: b }), `band ${b}`).toBe(b === band);
    });
    it('a range of bands takes everything between its ends', () => {
      expect(inLength(long('a', 7000), { lo: 2, hi: 3 })).toBe(true);
      expect(inLength(long('a', 1000), { lo: 2, hi: 3 })).toBe(false);
      expect(inLength(long('a', 12000), { lo: 2, hi: 3 })).toBe(false);
    });
    it('a route with no measured length is listed at the full range and left out of a narrower one', () => {
      expect(inLength(long('a', undefined), FULL_LENGTH)).toBe(true);
      expect(inLength(long('a', undefined), { lo: 1, hi: 3 })).toBe(false);
      expect(ids(purposeRows([r('g', '1'), r('n', null), long('p', 3000)], all))).toEqual(['g', 'p', 'n']);
      expect(ids(purposeRows([r('g', '1'), r('n', null), long('p', 3000)], { ...all, lengths: { lo: 2, hi: 2 } }))).toEqual(['p']);
    });
    it('a line with gaps is longer than it is drawn, so it is never put in a run with an upper end', () => {
      const gaps = (m: number) => ({ ...long('b', m), pieces: 'apart' as const });
      expect(inLength(gaps(3507), FULL_LENGTH)).toBe(true);
      expect(inLength(gaps(3507), { lo: 2, hi: 2 })).toBe(false);
      expect(inLength(gaps(3507), { lo: 3, hi: 3 })).toBe(false);
      expect(inLength(gaps(12000), { lo: 4, hi: 4 })).toBe(true);
      // Left out, but it may belong: the panel says so. 12 km drawn is not under 10 km whatever the gap.
      expect([[2, 2], [3, 3], [4, 4], [1, 1]].map(([lo, hi]) => mayBeInLength(gaps(3507), { lo, hi }))).toEqual([true, true, true, false]);
      expect(mayBeInLength(gaps(12000), { lo: 1, hi: 3 })).toBe(false);
      expect(mayBeInLength(gaps(3507), FULL_LENGTH)).toBe(false);
      expect(mayBeInLength(long('p', 3507), { lo: 3, hi: 3 })).toBe(false);
    });
    it('a line in pieces that touch is all drawn, so its length is its band', () =>
      expect(inLength({ ...long('b', 3507), pieces: 'joined' }, { lo: 2, hi: 2 })).toBe(true));
    it('counts over every length', () =>
      expect(purposeCount([r('g', null), long('p', 3000), r('s', '4')], 'day-hikes')).toBe(2));
    it('is toggled as grades are', () => {
      expect(toggleLength({ lo: 1, hi: 3 }, 1)).toEqual({ lo: 2, hi: 3 });
      expect(toggleLength({ lo: 2, hi: 2 }, 4)).toEqual({ lo: 2, hi: 4 });
      expect(toggleLength({ lo: 2, hi: 4 }, 2)).toEqual({ lo: 3, hi: 4 });
      expect(toggleLength({ lo: 2, hi: 2 }, 2)).toEqual({ lo: 2, hi: 2 });
      expect(toggleLength({ lo: 2, hi: 3 }, 5)).toEqual({ lo: 2, hi: 3 });
      expect(toggleLength({ lo: 2, hi: 3 }, 0)).toEqual({ lo: 2, hi: 3 });
    });
    it.each([1, 2, 3, 4])('with every length shown, pressing band %i asks for it alone', (b) =>
      expect(toggleLength(FULL_LENGTH, b)).toEqual({ lo: b, hi: b }));
    it('with every length shown, a press that is no band changes nothing', () =>
      expect(toggleLength(FULL_LENGTH, 7)).toEqual(FULL_LENGTH));
    it('leaves the grades as they toggled before', () => expect(toggleGrade({ lo: 1, hi: 4 }, 5)).toEqual({ lo: 1, hi: 5 }));
  });

  describe('the address', () => {
    it('is a purpose in the address, every length by default', () => expect(at('?for=day-hikes')).toEqual(all));
    it.each([
      ['2-10', { lo: 2, hi: 3 }], ['0-2', { lo: 1, hi: 1 }], ['10-', { lo: 4, hi: 4 }], ['5-', { lo: 3, hi: 4 }], ['0-10', { lo: 1, hi: 3 }], ['2-5', { lo: 2, hi: 2 }]
    ])('reads km=%s', (km, lengths) => expect(at(`?for=day-hikes&km=${km}`).lengths).toEqual(lengths));
    it.each(['', 'abc', '3-7', '5-2', '2-2', '-2', '2', '0-', '2-10-20', '10-0'])('km=%s is every length', (km) =>
      expect(at(`?for=day-hikes&km=${km}`)).toEqual(all));
    it('ignores grades and kinds, and other purposes ignore km', () => {
      expect(at('?for=day-hikes&grades=2-3&hide=cave')).toEqual(all);
      expect(at('?for=scrambles&km=2-5')).toEqual({ id: 'scrambles', grades: FULL_RANGE });
      expect(at('?for=multi-day&km=2-5')).toEqual({ id: 'multi-day', grades: FULL_RANGE });
    });
    it('writes the length in kilometres, and nothing for every length', () => {
      expect(homeHref('', { area: null, purpose: all })).toBe('/?for=day-hikes');
      expect(homeHref('', { area: null, purpose: { id: 'day-hikes', grades: FULL_RANGE } })).toBe('/?for=day-hikes');
      expect(homeHref('', { area: 'a', purpose: { ...all, lengths: { lo: 2, hi: 3 } } })).toBe('/?area=a&for=day-hikes&km=2-10');
      expect(homeHref('', { area: null, purpose: { ...all, lengths: { lo: 4, hi: 4 } } })).toBe('/?for=day-hikes&km=10-');
      expect(homeHref('', { area: null, purpose: { ...all, lengths: { lo: 1, hi: 1 } } })).toBe('/?for=day-hikes&km=0-2');
    });
    it.each([{ lo: 1, hi: 1 }, { lo: 2, hi: 3 }, { lo: 3, hi: 4 }, { lo: 1, hi: 4 }])('round-trips %o', (lengths) => {
      const p = { ...all, lengths };
      expect(purposeFromUrl(new URL('https://x.test' + homeHref('', { area: null, purpose: p })))).toEqual(p);
    });
  });

  it('lists no places and leaves the map\'s landmarks as the reader has them', () => {
    expect(def.listsPlaces).toBe(false);
    expect(def.landmarks).toBeNull();
  });
  it('says there are none, and says so differently when a length is chosen', () => {
    expect(def.empty('Cape Town', all)).toBe('No day hikes in Cape Town yet.');
    expect(def.empty('Cape Town', { id: 'day-hikes', grades: FULL_RANGE })).toBe('No day hikes in Cape Town yet.');
    expect(def.empty('Cape Town', { ...all, lengths: { lo: 4, hi: 4 } })).toBe('No day hikes of this length in Cape Town.');
  });
  it('offers the region with the most when the open one has none', () => {
    const region = (id: string, entries: RouteIndexEntry[]) => ({ id, label: id.toUpperCase(), entries });
    expect(purposeElsewhere([region('here', [r('s', '4')]), region('a', [r('x', null)]), region('b', [r('y', null), r('z', '1')])], 'here')['day-hikes'])
      .toEqual({ regionId: 'b', regionName: 'B', count: 2 });
  });
});
