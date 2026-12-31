import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import TrailFacts from './TrailFacts.svelte';
import type { TrailExtra } from '../data/types';

const osm: TrailExtra = {
  osmRelation: 6305522, difficulty: 'Mountain hiking (SAC T2)', basis: 'osm', descentM: 150, legs: [], sourceText: null,
  notes: [{ text: 'Starts at Kloof Nek.', sources: [{ title: 'Pipe Track (Secret Cape Town)', url: 'https://secretcapetown.co.za/pipe' }] }],
  lineFromOsm: false,
  links: [{ title: 'On OpenStreetMap', host: 'OpenStreetMap', url: 'https://www.openstreetmap.org/relation/6305522' }]
};
const hand: TrailExtra = {
  osmRelation: null, difficulty: null, basis: 'mixed', descentM: null, sourceText: 'SummitPost', notes: [], links: [], lineFromOsm: false,
  legs: [
    { from: 'Pells Hut', to: 'Croquet Green', note: 'No water.', approximate: false },
    { from: 'Croquet Green', to: 'Perry Refuge', note: null, approximate: true }
  ]
};

describe('TrailFacts', () => {
  it('warns that a path OSM grades as a scramble has nothing written about it, and says nothing for an easier one', () => {
    const view = render(TrailFacts, { trail: { ...osm, osmRelation: null, osmWay: 9, difficulty: 'Alpine hiking (SAC T4)' }, source: 'openstreetmap' });
    expect(screen.getByTestId('scramble-warning').textContent).toMatch(/grades this as a scramble.*Go with someone who knows it/s);
    view.unmount();
    render(TrailFacts, { trail: osm, source: 'openstreetmap' });
    expect(screen.queryByTestId('scramble-warning')).toBeNull();
  });

  it("gives a guide's route no such warning: the guide has its own grade", () => {
    render(TrailFacts, { trail: { ...osm, difficulty: 'Alpine hiking (SAC T4)' }, source: 'mountain-meanders' });
    expect(screen.queryByTestId('scramble-warning')).toBeNull();
  });

  it('says what a line taken from a named path leaves out of the route', () => {
    render(TrailFacts, { trail: { ...osm, osmRelation: null, osmWay: 9, lineFromOsm: true, notDrawn: 'The top pitch is not drawn.' }, source: 'mountain-meanders' });
    expect(screen.getByText(/its line here is that path's/)).toBeTruthy();
    expect(screen.getByTestId('not-drawn').textContent).toBe('The top pitch is not drawn.');
  });

  it('names OpenStreetMap as the source of an OSM route and gives its difficulty', () => {
    render(TrailFacts, { trail: osm, source: 'openstreetmap' });
    expect(screen.getByText(/named route in OpenStreetMap/)).toBeTruthy();
    expect(screen.getByText('Mountain hiking (SAC T2)')).toBeTruthy();
  });

  it('shows sourced notes with the pages they come from', () => {
    render(TrailFacts, { trail: osm, source: 'openstreetmap' });
    expect(screen.getByText('Starts at Kloof Nek.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Pipe Track (Secret Cape Town)' }).getAttribute('href')).toBe('https://secretcapetown.co.za/pipe');
    expect(screen.getByRole('link', { name: /On OpenStreetMap/ })).toBeTruthy();
  });

  it('says plainly when a hand-built line is approximate, leg by leg', () => {
    render(TrailFacts, { trail: hand, source: 'kaapspoor' });
    expect(screen.getByText(/approximate in places/i)).toBeTruthy();
    expect(screen.getByText(/Croquet Green → Perry Refuge/)).toBeTruthy();
    expect(screen.getByText('(approximate)')).toBeTruthy();
    expect(screen.getByText('No water.')).toBeTruthy();
    expect(screen.getByText(/SummitPost/)).toBeTruthy();
  });

  it("says when a guide route's line is OpenStreetMap's", () => {
    render(TrailFacts, { trail: { ...osm, lineFromOsm: true }, source: 'mountain-meanders' });
    expect(screen.getByText(/its line here is OpenStreetMap's/)).toBeTruthy();
  });

  it('separates the pages a note comes from', () => {
    const two = { ...osm, notes: [{ text: 'T.', sources: [{ title: 'One', url: 'https://a.example/1' }, { title: 'Two', url: 'https://a.example/2' }] }] };
    const { container } = render(TrailFacts, { trail: two, source: 'openstreetmap' });
    expect(container.textContent).toMatch(/One, Two/);
  });

  it('adds only the OSM facts to a guide route', () => {
    render(TrailFacts, { trail: osm, source: 'mountain-meanders' });
    expect(screen.queryByText(/^From a named route/)).toBeNull();
    expect(screen.getByText(/Also a named route in OpenStreetMap/)).toBeTruthy();
  });
});
