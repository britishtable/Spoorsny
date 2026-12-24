import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import MultiDayHike from './MultiDayHike.svelte';
import { hikeOf } from '../../../scripts/multi-day';
import { readMultiDay } from '../../../scripts/transform';

// The committed hikes, built as the transform builds them, and the region's committed write-ups.
const data = resolve(__dirname, '../../../../data');
const { file, days: built } = readMultiDay(data, 'hex-river');
const hike = (id: string) => hikeOf('hex-river', file.hikes.find((h) => h.id === id)!, built.features.filter((f) => f.properties.hike === id));
const traverse = hike('hex-traverse');
const arangieskop = hike('arangieskop');

beforeEach(() => {
  vi.stubGlobal('fetch', async (url: string) => {
    const name = url.replace(/^.*\/data\//, '');
    const body = name.endsWith('.json') ? JSON.parse(readFileSync(resolve(data, name), 'utf8')) : { type: 'FeatureCollection', features: [] };
    return { ok: true, json: async () => body } as Response;
  });
});
afterEach(() => vi.unstubAllGlobals());

const mount = (hike: typeof traverse, routeId: string, over: Record<string, unknown> = {}) => {
  const onday = vi.fn();
  const onplace = vi.fn();
  render(MultiDayHike, { props: { hike, routeId, onday, onplace, ...over } });
  return { onday, onplace };
};
const days = () => screen.getAllByRole('button', { name: /^Day \d/ });

describe('MultiDayHike: the Hex traverse', () => {
  it('sums up the hike with the month it was walked, never the dates', () => {
    mount(traverse, 'hex-river--hex-traverse');
    expect(screen.getByText('4 days · 26.1 km · ↑ 2,462 m · walked December 2026')).toBeTruthy();
  });

  it('lists its four days in order, each with from, to, measured distance and climb', () => {
    mount(traverse, 'hex-river--hex-traverse');
    expect(days().map((b) => b.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      '1 Day 1 Thomas Hut car park (Fairy Glen) to Thomas Hut 5.1 km · ↑ 952 m',
      '2 Day 2 Thomas Hut to Perry Refuge 7.9 km · ↑ 882 m',
      '3 Day 3 Perry Refuge to Hoare Hut 8.7 km · ↑ 582 m',
      '4 Day 4 Hoare Hut to Waaihoek car park 4.3 km · ↑ 46 m'
    ]);
    expect(screen.queryByText(/published/)).toBeNull();
  });

  it('chooses a day, and the chosen day again chooses the whole hike', async () => {
    const { onday } = mount(traverse, 'hex-river--hex-traverse', { chosen: 2 });
    expect(days()[1].getAttribute('aria-pressed')).toBe('true');
    expect(days()[0].getAttribute('aria-pressed')).toBe('false');
    await fireEvent.click(days()[2]);
    expect(onday).toHaveBeenLastCalledWith(3);
    await fireEvent.click(days()[1]);
    expect(onday).toHaveBeenLastCalledWith(null);
  });

  it("names each night's hut with its write-up, and opens its card", async () => {
    const { onplace } = mount(traverse, 'hex-river--hex-traverse');
    const hut = await screen.findByRole('button', { name: 'Hoare Hut' });
    expect(screen.getByText(/^The UCT Mountain and Ski Club's main hut on Zuurberg, built in 1971, at about 1,760 m\./)).toBeTruthy();
    await fireEvent.click(hut);
    expect(onplace).toHaveBeenCalledWith(expect.objectContaining({ name: 'Hoare Hut', kind: 'hut' }));
    expect(screen.getAllByText('Sleep:')).toHaveLength(3);
  });

  it("gives each night's whole write-up, so a lock, a key or a booking is never cut off, with its sources", async () => {
    mount(traverse, 'hex-river--hex-traverse');
    await screen.findByRole('button', { name: 'Hoare Hut' });
    // The write-up's last sentence: nothing after the first is cut off.
    expect(screen.getByText(/It sleeps 20 or more and is known for its 'loo with a view'\./)).toBeTruthy();
    expect(screen.getByText(/MCSA members book through the Hut Convenor at least four working days ahead/)).toBeTruthy();
    const hoare = screen.getByText(/loo with a view/).closest('.sleep')!;
    expect(hoare.querySelectorAll('a[href^="http"]').length).toBeGreaterThan(0);
  });

  it('gives the whole write-up on the page too', async () => {
    render(MultiDayHike, { props: { hike: traverse, routeId: 'hex-river--hex-traverse' } });
    await waitFor(() => expect(screen.getByText(/known for its 'loo with a view'\./)).toBeTruthy());
  });

  it("puts the walker's waypoints in walking order, as written, and marks the warnings as warnings", () => {
    mount(traverse, 'hex-river--hex-traverse');
    const items = screen.getByRole('heading', { name: 'On the ground' }).nextElementSibling!.querySelectorAll('li');
    expect(items).toHaveLength(20);
    const warned = [...items].filter((li) => li.textContent?.includes('Warning'));
    expect(warned.map((li) => li.querySelector('.wp-name')?.textContent)).toEqual([
      "Don't go here by mistake!",
      "Stay at correct altitude here or you won't get right traverse line"
    ]);
    expect(screen.getByText(/Sign in book/).parentElement!.textContent).toMatch(/1\.\d km from the line/);
    expect(screen.getByText('Fairy Glen entrance').parentElement!.querySelector('.wp-meta')?.textContent).toBe('Day 1 · 2.5 km from the line');
  });

  it('says who to book each night with, in the words of the page it links to', () => {
    mount(traverse, 'hex-river--hex-traverse');
    expect(screen.getByRole('heading', { name: 'Permits and bookings' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Thomas Hut: MCSA Worcester Section' }).getAttribute('href')).toBe('https://worcester.mcsa.org.za/properties/thomas-hut/');
    expect(screen.getByText('MCSA members book through the Hut Convenor at least four working days in advance.')).toBeTruthy();
    expect(screen.getByText('A small emergency shelter. The section lists no permit for MCSA members.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'hoarehutt@gmail.com' }).getAttribute('href')).toBe('mailto:hoarehutt@gmail.com');
    expect(screen.getByRole('link', { name: 'witels.bookings@gmail.com' })).toBeTruthy();
  });

  it('gives the variants in the walker\'s words, with no source to name', () => {
    mount(traverse, 'hex-river--hex-traverse');
    expect(screen.getByText('It has been done in other numbers of days; this split is very reasonable for non-experts.')).toBeTruthy();
  });

  it('on the page, with no map to choose on, lists the days and huts as text', async () => {
    render(MultiDayHike, { props: { hike: traverse, routeId: 'hex-river--hex-traverse' } });
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    await waitFor(() => expect(screen.getByText(/one-room hut/)).toBeTruthy());
  });
});

describe('MultiDayHike: Arangieskop', () => {
  it('shows the published distances, said as published and with their source, and not the measured ones', () => {
    mount(arangieskop, 'osm-14139322');
    expect(screen.getByText('2 days · 9.5 + 11.4 km published · ↑ ≈1,614 m · line mapped on OpenStreetMap')).toBeTruthy();
    expect(days().map((b) => b.querySelector('.fig')?.textContent)).toEqual(['9.5 km published · ↑ ≈1,245 m', '11.4 km published · ↑ ≈369 m']);
    expect(screen.queryByText(/8\.0 km|9\.2 km|17\.2 km|20\.9/)).toBeNull();
    const by = screen.getByText(/Day distances as published by/);
    expect(by.querySelector('a')?.getAttribute('href')).toBe('https://www.robertsonr62.com/product-page/arangieskop-hiking-trail');
  });

  it('lists its sources and who to book with', () => {
    mount(arangieskop, 'osm-14139322');
    const sources = screen.getByRole('heading', { name: 'Sources' }).nextElementSibling!;
    expect([...sources.querySelectorAll('a')].map((a) => a.textContent)).toEqual([
      'Arangieskop Hiking Trail - Robertson Tourism',
      'Arangieskop Hiking Trail in Robertson, Western Cape - SA-Venues',
      'Arangieskop Weekend Trail 25 to 27 August 2017 - Mountain Club of South Africa, South Cape'
    ]);
    expect(screen.getByRole('link', { name: 'Langeberg Municipality trail bookings' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'trailbookings@langeberg.gov.za' }).getAttribute('href')).toBe('mailto:trailbookings@langeberg.gov.za');
    expect(screen.getByRole('link', { name: '+27 23 626 8200' }).getAttribute('href')).toBe('tel:+27236268200');
  });

  it('names its alternative route as its source words it, with the source', () => {
    mount(arangieskop, 'osm-14139322');
    const v = screen.getByText(/There is an alternative route on Day 2/);
    expect(v.querySelector('a')?.textContent).toBe('Arangieskop Hiking Trail - Robertson Tourism');
  });

  it('has no "On the ground" with no waypoints', () => {
    mount(arangieskop, 'osm-14139322');
    expect(screen.queryByRole('heading', { name: 'On the ground' })).toBeNull();
  });
});

describe('MultiDayHike: a closure and what a page says of a day', () => {
  const notice = { title: 'Post flood updates, May 2026 - CapeNature', url: 'https://example.org/notice.pdf' };
  const closure = { text: "Area B, 'Closed for day and overnight hiking until December 2026.'", date: '2026-05-27', source: notice };
  const article = { title: 'An article', url: 'https://example.org/article' };

  it("says a closure first, in the managing body's words, with its notice's date and source", () => {
    mount({ ...traverse, closure }, 'hex-river--hex-traverse');
    const box = screen.getByRole('note', { name: 'Closure notice of 27 May 2026 (may have changed)' });
    expect(box.textContent).toContain("Area B, 'Closed for day and overnight hiking until December 2026.'");
    expect(box.querySelector('a')?.getAttribute('href')).toBe(notice.url);
    // Before the summary and the days: nothing about the hike is read before it.
    const daysHeading = screen.getByRole('heading', { name: 'Days' });
    expect(box.compareDocumentPosition(daysHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(box.compareDocumentPosition(screen.getByText(/^4 days · /)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('says nothing of a closure when there is none', () => {
    mount(traverse, 'hex-river--hex-traverse');
    expect(screen.queryByRole('note', { name: /^Closure notice/ })).toBeNull();
  });

  it("gives a day's note in its source's words, with the source", () => {
    const dayList = traverse.dayList.map((d) => (d.day === 2 ? { ...d, note: { text: '(14–17.5km; 7 hours)', source: article } } : d));
    mount({ ...traverse, dayList }, 'hex-river--hex-traverse');
    const note = screen.getByText('(14–17.5km; 7 hours)');
    expect(note.closest('li')?.textContent).toContain('Thomas Hut to Perry Refuge');
    expect(screen.getByRole('link', { name: 'An article' }).getAttribute('href')).toBe(article.url);
  });
});

describe('MultiDayHike: a hike whose line has a gap (the Ribbok)', () => {
  const gg = readMultiDay(data, 'golden-gate');
  const ribbok = hikeOf('golden-gate', gg.file.hikes[0], gg.days.features);

  it('says its distance is of what is mapped, on the hike and on each day, and never calls the line mapped or approximate', () => {
    mount(ribbok, 'osm-way-52021956');
    expect(screen.getByText('2 days · 22.3 km mapped · ↑ 1,254 m · the rest not drawn')).toBeTruthy();
    expect(days().map((d) => d.textContent)).toEqual([expect.stringContaining('12.5 km mapped'), expect.stringContaining('9.8 km mapped')]);
    expect(screen.getByText(/Part of this hike is not mapped\. No line is drawn there/)).toBeTruthy();
    expect(screen.queryByText(/approximate/)).toBeNull();
    expect(screen.queryByText(/line mapped on OpenStreetMap/)).toBeNull();
  });

  it('says nothing of a gap for a hike that has none', () => {
    mount(traverse, 'hex-river--hex-traverse');
    expect(screen.queryByText(/Part of this hike is not mapped/)).toBeNull();
  });
});
