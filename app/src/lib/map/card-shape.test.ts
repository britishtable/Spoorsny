import { describe, expect, it } from 'vitest';
import { hoursToday, noticeChips, placeChips, routeChips, splitSummary, textSection } from './card-shape';
import { formatDuration } from './trip-progress';
import { walkS } from './walking-time';
import type { Notice } from '../data/notices';
import type { PlaceEntry, PlaceGate } from './places';

describe('splitSummary', () => {
  it('takes two sentences and leaves the rest', () => {
    expect(splitSummary('A garden. Walkers come for trails. SANBI says two routes are safe.'))
      .toEqual({ summary: 'A garden. Walkers come for trails.', rest: ['SANBI says two routes are safe.'] });
  });
  it('does not cut at an abbreviation', () => {
    expect(splitSummary('St. James Peak is above St. James. It is steep.').summary)
      .toBe('St. James Peak is above St. James. It is steep.');
    expect(splitSummary('Named by Mt. Rhodes, e.g. Devil’s Peak, i.e. No. Two. Built c. 1900. Third.', 1).summary)
      .toBe('Named by Mt. Rhodes, e.g. Devil’s Peak, i.e. No. Two.');
  });
  it('splits after a question or an exclamation too', () => {
    expect(splitSummary('Why go? The view! It is far.'))
      .toEqual({ summary: 'Why go? The view!', rest: ['It is far.'] });
  });
  it('stops at one sentence when the second would pass 140 characters, and never cuts a sentence', () => {
    const long = `${'Very '.repeat(50)}long.`;
    expect(splitSummary(`Short. ${long}`)).toEqual({ summary: 'Short.', rest: [long] });
    expect(splitSummary(long)).toEqual({ summary: long, rest: [] });
  });
  it('takes a second sentence up to 140 characters in all, and no further', () => {
    const first = `${'a'.repeat(68)}.`;
    expect(splitSummary(`${first} B${'b'.repeat(68)}.`).rest).toEqual([]);
    expect(splitSummary(`${first} B${'b'.repeat(69)}.`).summary).toBe(first);
  });
  it('keeps paragraphs apart, the summary from the first only', () => {
    expect(splitSummary('One.\n\nTwo. Three.')).toEqual({ summary: 'One.', rest: ['Two. Three.'] });
  });
  it('is empty for empty text', () => {
    expect(splitSummary('  ')).toEqual({ summary: '', rest: [] });
  });
});

describe('textSection', () => {
  it('makes a list of an array and paragraphs of a string', () => {
    expect(textSection('Rules', ['No bikes', 'No fires']))
      .toEqual({ heading: 'Rules', body: { type: 'list', items: ['No bikes', 'No fires'] } });
    expect(textSection('Safety', 'Walk in groups.\nTake water.'))
      .toEqual({ heading: 'Safety', body: { type: 'text', paragraphs: ['Walk in groups.', 'Take water.'] } });
  });
  it('is null with nothing to say', () => {
    expect(textSection('Rules', undefined)).toBeNull();
    expect(textSection('Rules', '')).toBeNull();
    expect(textSection('Rules', [])).toBeNull();
  });
});

const hours = [{ months: [9, 3] as [number, number], open: '08:00', close: '19:00' }, { months: [4, 8] as [number, number], open: '08:00', close: '18:00' }];

describe('hoursToday', () => {
  it('says the summer hours on 31 March and the winter hours on 1 April', () => {
    expect(hoursToday(hours, new Date(2027, 2, 31))).toBe('08:00–19:00 today');
    expect(hoursToday(hours, new Date(2027, 3, 1))).toBe('08:00–18:00 today');
  });
  it('wraps the year', () => {
    expect(hoursToday(hours, new Date(2027, 0, 1))).toBe('08:00–19:00 today');
    expect(hoursToday(hours, new Date(2027, 8, 1))).toBe('08:00–19:00 today');
  });
  it('is null with no hours, or none for this month', () => {
    expect(hoursToday(undefined, new Date(2027, 0, 1))).toBeNull();
    expect(hoursToday([hours[1]], new Date(2027, 0, 1))).toBeNull();
  });
});

describe('placeChips', () => {
  const entry: PlaceEntry = { name: 'K', kind: 'garden', about: 'A garden.', sources: [], checked: '2026-12-21' };
  const now = new Date(2026, 11, 22);
  const gates = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `Gate ${i + 1}` }) as PlaceGate);
  it('says the facts it has, a permit in the warn tone', () => {
    expect(placeChips({ ...entry, fee: { chip: 'R110 adults' }, gates: gates(3), permit: 'Permit needed' }, now))
      .toEqual([{ label: 'Fee', value: 'R110 adults' }, { label: 'Gates', value: '3 gates' }, { label: 'Permit', value: 'Permit needed', tone: 'warn' }]);
  });
  it('keeps them in order: fee, gates, hours, dogs, bikes, permit', () => {
    const c = placeChips({ ...entry, permit: 'P', bikes: 'No bikes', dogs: 'No dogs', hours, gates: gates(1), fee: { chip: 'Free' } }, now);
    expect(c.map((x) => x.label)).toEqual(['Fee', 'Gates', 'Hours', 'Dogs', 'Bikes', 'Permit']);
    expect(c.map((x) => x.value)).toEqual(['Free', '1 gate', '08:00–19:00 today', 'No dogs', 'No bikes', 'P']);
  });
  it('leaves out what it does not know', () => {
    expect(placeChips(entry, now)).toEqual([]);
    expect(placeChips({ ...entry, gates: [] }, now)).toEqual([]);
  });
});


describe('routeChips', () => {
  const none: Parameters<typeof routeChips>[0] = { grade: null, time: null, heightGain: null };
  const stats = { distanceM: 2440, ascentM: 519.6 };

  it('says a shape in words', () => {
    const none = { grade: null, time: null, heightGain: null };
    expect(routeChips({ ...none, shape: 'out-and-back' })).toEqual([{ label: 'Shape', value: 'There and back' }]);
    expect(routeChips({ ...none, shape: 'one-way' })).toEqual([{ label: 'Shape', value: 'One way' }]);
  });

  it('says distance, climb, time, grade and shape, in that order', () => {
    expect(routeChips({ grade: '3 *** on the edge', time: '5 hours', heightGain: '700 m', shape: 'loop' }, stats)).toEqual([
      { label: 'Distance', value: '2.4 km' },
      { label: 'Climb', value: '700 m' },
      { label: 'Time', value: '5 hours' },
      { label: 'Grade', value: '3', stars: '***' },
      { label: 'Shape', value: 'Loop' }
    ]);
  });
  it('says a line drawn in pieces is what is mapped, and gives the walk no time', () => {
    const r = { ...none, publishedTime: false };
    expect(routeChips(r, { distanceM: 3507, ascentM: 62, pieces: 'apart' })).toEqual([
      { label: 'Distance', value: '3.5 km mapped' },
      { label: 'Climb', value: '≈ 62 m mapped' }
    ]);
    expect(routeChips(r, { distanceM: 3507, ascentM: 62 }).map((c) => c.label)).toEqual(['Distance', 'Climb', 'Time']);
  });
  it("gives a line with side paths its main line's length, and theirs apart from it", () => {
    expect(routeChips({ ...none, publishedTime: false }, { distanceM: 7590, ascentM: 400, pieces: 'joined', sideM: 5390 })).toEqual([
      { label: 'Distance', value: '7.6 km main line' },
      { label: 'Side paths', value: '5.4 km' },
      { label: 'Climb', value: '≈ 400 m' }
    ]);
  });
  it('gives a published length and whose it is, and how much of the walk is mapped', () => {
    const r = { ...none, publishedTime: false, publishedLength: { distanceM: 17000, by: 'CapeNature', url: 'x' } };
    expect(routeChips(r, { distanceM: 12700, ascentM: 900, pieces: 'apart', sideM: 0 })).toEqual([
      { label: 'Distance', value: '17 km (CapeNature)' },
      { label: 'Mapped', value: '12.7 km' },
      { label: 'Climb', value: '≈ 900 m mapped' }
    ]);
    expect(routeChips({ ...r, publishedLength: { distanceM: 4200, by: 'OpenStreetMap', url: 'x' } }, { distanceM: 2380, ascentM: null, pieces: 'joined', sideM: 1500 }).slice(0, 2)).toEqual([
      { label: 'Distance', value: '4.2 km (OpenStreetMap)' },
      { label: 'Mapped', value: '3.9 km' }
    ]);
  });
  it('gives the whole of a walk there and back: twice the line, and the climbs of both ways', () => {
    const r = { ...none, publishedTime: false, shape: 'out-and-back' as const };
    const line = { distanceM: 2700, ascentM: 300, descentM: 40 };
    const chips = routeChips(r, line);
    expect(chips.slice(0, 2)).toEqual([
      { label: 'Distance', value: '5.4 km there and back' },
      { label: 'Climb', value: '≈ 340 m' }
    ]);
    // The distance has said it: no second chip for the shape.
    expect(chips.map((c) => c.label)).toEqual(['Distance', 'Climb', 'Time']);
    // Out by the model, then back by it: 2.7 km up 300 m and down 40 m, then the other way about.
    const s = walkS({ distanceM: 2700, climbM: 300, descentM: 40 }, null) + walkS({ distanceM: 2700, climbM: 40, descentM: 300 }, null);
    expect(chips[2].value).toBe(`≈ ${formatDuration(Math.ceil(s / 600) * 600)} (estimate)`);
    expect(chips[2].title).toMatch(/there and back/);
  });
  it('gives no time to a walk there and back that is too long for a day, though its line alone is not', () => {
    const line = { distanceM: 13_000, ascentM: 100, descentM: 100 };
    expect(routeChips({ ...none, publishedTime: false }, line).map((c) => c.label)).toContain('Time');
    expect(routeChips({ ...none, publishedTime: false, shape: 'out-and-back' }, line).map((c) => c.label)).not.toContain('Time');
  });
  it("keeps the guide's own time and height gain on a walk there and back", () => {
    const chips = routeChips({ ...none, time: '4-5 hrs there and back', heightGain: '200 m', shape: 'out-and-back' }, { distanceM: 4526, ascentM: 184, descentM: 0 });
    expect(chips.map((c) => c.value)).toEqual(['9.1 km there and back', '200 m', '4-5 hrs there and back']);
  });
  it('leaves out what it does not know', () => {
    expect(routeChips(none)).toEqual([]);
    expect(routeChips({ ...none, time: 'N/A', heightGain: 'N/A' }, null)).toEqual([]);
  });
  const value = (r: Partial<typeof none>, line?: typeof stats) =>
    routeChips({ ...none, ...r }, line).find((c) => c.label !== 'Distance')?.value;
  it("keeps the guide's own height gain ahead of the computed one", () => {
    expect(value({ heightGain: '560m : from Rontree parking 170m to 730m approx' }, stats)).toBe('560m');
    expect(value({ heightGain: 'approx 750m : from 650m to 1420m' }, stats)).toBe('approx 750m');
    expect(value({ heightGain: 'approx. 750m' }, stats)).toBe('approx 750m');
    expect(value({ heightGain: '~300 m' }, stats)).toBe('~300 m');
    expect(value({ heightGain: '+/-700m : From approximately 350m to 1040m' }, stats)).toBe('+/-700m');
    expect(value({ heightGain: '630m : from 30m to 660m (540 on B route)' })).toBe('630m');
    expect(value({ heightGain: '1000m From Newlands Forest (90m)' })).toBe('1000m');
    expect(value({ heightGain: '. 528m' })).toBe('528m');
  });
  it('measures the climb only where the guide gives no gain figure', () => {
    for (const heightGain of ['200m at Constantia Nek, 600m at turn off Disa Gorge path, 720m on ridge', '550m to 705m', '0 to 140m', 'gradual', 'A few 100m on a good zig zag path']) {
      expect(value({ heightGain }, stats), heightGain).toBe('≈ 520 m');
      expect(value({ heightGain }), heightGain).toBeUndefined();
    }
  });
  it('cuts a time only at a hedge that drops no figure or way', () => {
    for (const time of [
      '1-3 Hours up. 30 minutes - 1.5 Hours down',
      '4-6 Hours up depending on rope setup & group size . 2 Hours down',
      '5-7 hours, 4 up, 3 down (via Saaltjie)',
      '2 hrs depending on party, or longer via the Contour Path',
      '5 hrs up and down for a fit party, 7 hrs for average party. 3-4 hours if using one of the shorter options.'
    ]) expect(value({ time })).toBe(time);
    expect(value({ time: '4 hrs up , 2-3 down depending on route' })).toBe('4 hrs up , 2-3 down');
    expect(value({ time: '4-5 hrs up (with stops) , 2hrs down depending on route' })).toBe('4-5 hrs up (with stops) , 2hrs down');
    expect(value({ time: '5-8 Hours Hugely dependant on what pace you can manage. Allow ample time' })).toBe('5-8 Hours');
    expect(value({ time: '20 mins (provided no one freaks out)' })).toBe('20 mins');
    expect(value({ time: '1 hour, depending on stops' })).toBe('1 hour');
    expect(value({ time: '. 5-6 hours' })).toBe('5-6 hours');
  });
  it('marks a grade read from prose, and keeps a short grade it cannot parse', () => {
    expect(routeChips({ ...none, grade: 'B', gradeSource: 'prose' })).toEqual([{ label: 'Grade', value: 'B~', title: 'Inferred from prose, not a labelled field' }]);
    expect(routeChips({ ...none, grade: 'Moderate walk' })).toEqual([{ label: 'Grade', value: 'Moderate walk' }]);
    expect(routeChips({ ...none, grade: 'Mostly a walk, with one awkward step near the top' })).toEqual([]);
  });
});

describe('routeChips: an estimated time', () => {
  const r = { grade: null, time: null, heightGain: null };
  const stats = { distanceM: 5000, ascentM: 600, descentM: 0 };

  it('estimates from the line when no source gives a time, and says it is an estimate', () => {
    const t = routeChips({ ...r, publishedTime: false }, stats).find((c) => c.label === 'Time');
    expect(t).toMatchObject({ value: '≈ 3 h 40 (estimate)', tone: 'muted' });
    expect(t?.title).toMatch(/Estimated for the line as drawn.*Nothing says how rough/);
  });
  it('allows for the ground: the grade, or how OpenStreetMap rates it', () => {
    const time = (o: object) => routeChips({ ...r, publishedTime: false, ...o }, stats).find((c) => c.label === 'Time')?.value;
    expect(time({ difficulty: 'Hiking (SAC T1)' })).toBe('≈ 3 h 20 (estimate)');
    expect(time({ grade: '4 ***' })).toBe('≈ 4 h 40 (estimate)');
  });
  it('never estimates where a source gives a time, or where that is not known', () => {
    expect(routeChips({ ...r, publishedTime: true }, stats).some((c) => /estimate/.test(c.value))).toBe(false);
    expect(routeChips(r, stats).some((c) => /estimate/.test(c.value))).toBe(false);
  });
  it("never puts an estimate beside the guide's own time", () => {
    expect(routeChips({ ...r, time: '5 hours', publishedTime: false }, stats).filter((c) => c.label === 'Time')).toEqual([{ label: 'Time', value: '5 hours' }]);
  });
  it('leaves the estimate to the plan when asked to', () => {
    expect(routeChips({ ...r, publishedTime: false }, stats, { estimate: false }).some((c) => c.label === 'Time')).toBe(false);
  });
});

describe('noticeChips', () => {
  const n = (o: Partial<Notice>): Notice => ({
    id: 'n1', kind: 'closed', routeIds: ['skeleton'], text: 'Closed.', source: 'SANParks', from: '2026-12-01', until: null, checked: '2026-12-20', ...o
  });
  const today = new Date('2026-12-22T10:00:00Z');

  it("says a route's current closure as a warning, by its date", () => {
    expect(noticeChips([n({})], 'skeleton', today)).toEqual([{ label: 'Closed', value: 'Closure notice of 1 December 2026', tone: 'warn' }]);
  });
  it('says a restriction too, and an old one may have changed', () => {
    expect(noticeChips([n({ kind: 'restricted', from: '2026-01-05' })], 'skeleton', today)).toEqual([
      { label: 'Notice', value: 'Notice of 5 January 2026 (may have changed)', tone: 'warn' }
    ]);
  });
  it("leaves out other routes' notices, ended ones, and advice", () => {
    expect(noticeChips([n({ routeIds: ['other'] }), n({ until: '2026-12-10' }), n({ kind: 'advice' })], 'skeleton', today)).toEqual([]);
  });
});
