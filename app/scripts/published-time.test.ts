import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mentionsDuration, withPublishedTime } from './published-time';

describe('mentionsDuration', () => {
  it.each([
    '6 hrs', '15 hours or more', '2-4 hrs', '5 to 6 hours up', 'about an hour', 'half an hour',
    '1h30', '3 h', '30 to 45 minutes', 'CapeNature allows about 8 hours', 'Time : 1-1.5 hours'
  ])('finds a time in "%s"', (s) => expect(mentionsDuration(s)).toBe(true));

  it.each(['560 m height gain', '17 km circular route', 'at 1,227 m', 'No starts after 10:00', 'Grade 3'])(
    'finds none in "%s"',
    (s) => expect(mentionsDuration(s)).toBe(false)
  );
});

describe('withPublishedTime', () => {
  const route = (over: object) => ({ id: 'r', time: null, sections: {}, description: '', ...over });

  it("counts the guide's time field, a section called Time, a time in the write-up, and the trail note's", () => {
    const notes = [{ osmWay: 7, name: 'x', text: 'CapeNature allows about 8 hours.', sources: [] }];
    const rs = [
      route({ id: 'a', time: '5 hours' }),
      route({ id: 'b', sections: { Time: '15 hours or more' } }),
      route({ id: 'c', sections: { 'Time/Distance': 'Long' } }),
      route({ id: 'd', sections: { 'Route Description': 'The route up takes 30 to 45 minutes.' } }),
      route({ id: 'e', trail: { osmRelation: null, osmWay: 7 } }),
      route({ id: 'f', sections: { Overview: 'A ridge of 600 m.' } }),
      route({ id: 'g', trail: { notes: [{ text: 'Allow 3 to 4 hours.' }] } })
    ];
    withPublishedTime(rs as never, notes);
    expect(rs.map((r) => (r as { publishedTime?: boolean }).publishedTime)).toEqual([true, true, true, true, true, false, true]);
  });
});

describe('the built routes', () => {
  const dir = resolve(__dirname, '../static/data/routes');
  const read = (id: string) => JSON.parse(readFileSync(resolve(dir, `${id}.json`), 'utf-8'));
  it.runIf(existsSync(dir)).each([
    'cape-country--winelands--du-toits-kloof-klein-drakenstein--du-toits-peak',
    'cape-country--winelands--du-toits-kloof-klein-drakenstein--bobbejaanskloof',
    'osm-way-229976810'
  ])('%s has a published time, so no estimate', (id) => {
    expect(read(id).publishedTime).toBe(true);
  });
});
