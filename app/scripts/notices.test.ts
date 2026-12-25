// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { validateNotices } from './notices';
import type { Notice, NoticesFile } from '../src/lib/data/notices';

const entry: Notice = {
  id: 'n', kind: 'closed', routeIds: ['a'], text: "'CLOSED'", source: 'CapeNature',
  sourceTitle: 'Cederberg visitor update - CapeNature', sourceUrl: 'https://www.capenature.co.za/u.pdf',
  date: '2026-12', from: '2026-12-01', until: null, checked: '2026-12-22'
};
const file = (notices: Notice[]): NoticesFile => ({ version: 1, updatedAt: '2026-12-22T12:00:00Z', notices });

describe('validateNotices', () => {
  const ids = new Set(['a', 'b']);
  it('accepts a well-formed file', () => {
    expect(validateNotices(file([entry]), ids)).toEqual([]);
  });
  it('refuses a notice the app would drop, an unknown route, a repeated id, an end before its start and a barred source', () => {
    const wrong = validateNotices(file([
      { ...entry, id: 'a1', routeIds: ['zz'] },
      { ...entry, id: 'a2', date: 'May 2026' },
      { ...entry, id: 'a3', kind: 'rumour' as never },
      { ...entry, id: 'a4', checked: '2026-12' },
      { ...entry, id: 'a5', text: ' ' },
      { ...entry, id: 'a6', sourceUrl: 'https://www.darklife.co.za/x' },
      { ...entry, id: 'a7', sourceUrl: 'https://www.alltrails.com/x' },
      { ...entry, id: 'a8', routeIds: [] },
      { ...entry, id: 'a9', until: '2026-11-01' },
      { ...entry, id: 'a9' }
    ]), ids);
    expect(wrong).toHaveLength(10);
    expect(wrong[0]).toContain('zz');
  });
});

describe('app/static/notices.json', () => {
  const real = JSON.parse(readFileSync(new URL('../static/notices.json', import.meta.url), 'utf-8')) as NoticesFile;
  it("quotes the managing body in every closure, restriction and advice, from a page it publishes", () => {
    for (const n of real.notices.filter((x) => ['closed', 'restricted', 'advice'].includes(x.kind))) {
      expect(n.text).toMatch(/'/);
      expect(n.sourceUrl).toMatch(/^https:\/\//);
    }
  });
  it("carries CapeNature's December 2026 Cederberg update on the Maltese Cross and the Wolfberg Cracks, and no May closure", () => {
    const on = (id: string) => real.notices.filter((n) => n.routeIds.includes(id));
    for (const id of ['cape-country--cederberg--maltese-cross-hike', 'cape-country--cederberg--wolfberg-cracks']) {
      const ns = on(id);
      expect(ns.map((n) => [n.kind, n.date])).toEqual([['advice', '2026-12']]);
      expect(ns[0].text).toContain('Hiking trails in Areas A, B and C are open');
    }
    expect(on('osm-way-222776883').map((n) => n.kind)).toEqual(['closed']);
  });
});

/** The words a note quotes, in either kind of quotation mark; an apostrophe inside a word ends nothing. */
const quotesIn = (text: string): string[] =>
  [...text.matchAll(/"([^"]+)"|(?<!\w)'((?:[^']|'(?=\w))+)'(?!\w)/g)].map((m) => m[1] ?? m[2]);
const SAYS_CLOSED = /\bclosed\b(?! shoes)|not open|no (?:access|entry)\b|not (?:currently )?accessible/i;

/**
 * Notes that quote a closure and carry no closure notice, each for a reason someone settled on:
 * the words are about another trail, a part of the route, or the land, or its source says both.
 */
const NOT_THE_ROUTES_OWN: Record<string, string> = {
  'osm-way-210645366': 'Nkutu Trail: the words are about the Nkutu falls; this trail is not on the reserve\'s map',
  'osm-way-747064175': 'Pumula Trail: the words are about The Wall, at its lower end'
};

/** Routes left without a closure notice whose words the check of quotes does not meet, and why (the owner, 25 December 2026). */
const LEFT_UNMARKED: Record<string, string> = {
  'osm-way-226973872': 'Long Shadows Trail: no access from the Everton side, at the far end only',
  'osm-way-449397897': 'Tweede Waterval: only the ascent above the usual end of the walk is closed',
  'osm-12240927': 'Grysbok Trail 2, Koeberg: Eskom does not say whether the reserve is open',
  'osm-12243337': 'Dikkop Trail, Koeberg: as Grysbok Trail 2',
  'cape-country--west-coast--koeberg-dikkop-trail': 'Koeberg Dikkop trail: as Grysbok Trail 2',
  'cape-country--west-coast--kooeberg-2': 'Koeberg: as Grysbok Trail 2'
};

/** Closed on the owner's decision of 25 December 2026, whether or not a note of the route's own quotes it. */
const HARKERVILLE = ['osm-way-448787118', 'osm-way-448783440', 'osm-way-456659292', 'osm-way-193479849', 'osm-way-1378717092', 'osm-way-1378717099'];

describe('a trail note that quotes a closure', () => {
  const data = new URL('../../data/', import.meta.url);
  const read = (name: string) => JSON.parse(readFileSync(new URL(name, data), 'utf-8'));
  interface TrailNote { osmRelation?: number; osmWay?: number; name: string; text: string }
  const quoting = readdirSync(data)
    .filter((f) => /^trail-notes-.*\.json$/.test(f))
    .flatMap((f) => read(f).trails as TrailNote[])
    .map((t) => ({ id: t.osmRelation ? `osm-${t.osmRelation}` : `osm-way-${t.osmWay}`, name: t.name, words: quotesIn(t.text).filter((q) => SAYS_CLOSED.test(q)) }))
    .filter((t) => t.words.length);
  const closed = (JSON.parse(readFileSync(new URL('../static/notices.json', import.meta.url), 'utf-8')) as NoticesFile)
    .notices.filter((n) => n.kind === 'closed');
  const noticeOf = (id: string) => closed.find((n) => n.routeIds.includes(id));

  it('has a closure notice, so every list says it too, or a reason why the words are not about the route', () => {
    expect(quoting.filter((t) => !noticeOf(t.id) && !NOT_THE_ROUTES_OWN[t.id]).map((t) => `${t.id} ${t.name}: ${t.words.join(' / ')}`)).toEqual([]);
  });

  it('is still there for every reason given, and none of them has a notice as well', () => {
    for (const id of Object.keys(NOT_THE_ROUTES_OWN)) expect(quoting.map((t) => t.id)).toContain(id);
    for (const id of [...Object.keys(NOT_THE_ROUTES_OWN), ...Object.keys(LEFT_UNMARKED)]) expect(noticeOf(id), id).toBeUndefined();
  });

  it("has the managing body's words in its notice as the note quotes them", () => {
    for (const id of ['osm-14013992', 'osm-way-440462381', 'osm-way-440462382', 'osm-way-866614919', 'osm-12271450',
      'osm-way-361978411', 'osm-way-362222025', 'osm-way-750776082', 'osm-way-551410601', 'osm-16454821']) {
      const words = quoting.find((t) => t.id === id)!.words.filter((w) => id !== 'osm-way-866614919' || w !== 'not open to the public');
      expect(words.length).toBeGreaterThan(0);
      for (const w of words) expect(noticeOf(id)?.text).toContain(w);
    }
  });

  it("closes the lines of the Harkerville Coastal trail and says SANParks does not give the part, and the Rainforest Trail at God's Window", () => {
    for (const id of HARKERVILLE) {
      expect(noticeOf(id)?.text).toContain('with the coastal section closed until the necessary work has been completed');
      expect(noticeOf(id)?.text).toContain('does not say which part');
    }
    expect(noticeOf('osm-way-33654843')?.text).toContain("has decided to temporarily close God's Window");
  });

  it('gives both of what SANBI says of the Grysbokkie Trail', () => {
    expect(noticeOf('osm-16454821')?.text).toMatch(/'currently closed'.*'open to all our visitors'/);
  });
});
