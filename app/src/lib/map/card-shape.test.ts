import { describe, expect, it } from 'vitest';
import { shapeFromPlain, splitSummary, textSection } from './card-shape';
import type { Card } from './info-card';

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
