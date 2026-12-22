import { describe, expect, it } from 'vitest';
import { hoursToday, placeChips, shapeFromPlain, splitSummary, textSection } from './card-shape';
import type { Card } from './info-card';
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
  it('stops at one sentence when the second would pass 240 characters, and never cuts a sentence', () => {
    const long = `${'Very '.repeat(50)}long.`;
    expect(splitSummary(`Short. ${long}`)).toEqual({ summary: 'Short.', rest: [long] });
    expect(splitSummary(long)).toEqual({ summary: long, rest: [] });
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

describe('shapeFromPlain', () => {
  it('gives plain text a summary and one folded More section', () => {
    const c = shapeFromPlain({ title: 'Path', text: 'One. Two. Three.' });
    expect(c).toEqual({
      title: 'Path', summary: 'One. Two.',
      sections: [{ heading: 'More', body: { type: 'text', paragraphs: ['Three.'] } }]
    });
  });
  it('takes lines after the text, but leaves a warning where it is seen', () => {
    const warn = { text: 'Closed.', tone: 'warn' as const };
    const c = shapeFromPlain({ title: 'Path', lines: [{ text: 'Gravel' }, { text: 'No bikes', tone: 'muted' }, warn] });
    expect(c.summary).toBe('Gravel');
    expect(c.sections).toEqual([{ heading: 'More', body: { type: 'text', paragraphs: ['No bikes'] } }]);
    expect(c.lines).toEqual([warn]);
  });
  it('adds no section when the summary says it all', () => {
    expect(shapeFromPlain({ title: 'Path', text: 'One.' })).toEqual({ title: 'Path', summary: 'One.' });
  });
  it('leaves a card that already has the shape, or has no words, as it is', () => {
    const shaped: Card = { title: 'P', text: 'One.', summary: 'Mine.' };
    expect(shapeFromPlain(shaped)).toBe(shaped);
    const bare: Card = { title: 'P' };
    expect(shapeFromPlain(bare)).toBe(bare);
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

