import { render, screen } from '@testing-library/svelte';
import { describe, it, expect } from 'vitest';
import ProvenanceNote from './ProvenanceNote.svelte';
import type { RouteIndexEntry } from '../data/types';

const base: RouteIndexEntry = { id: 'a', title: 'Blind Gully', area: ['x'],
  coords: { lat: 0, lon: 0, zoom: 1 }, coordsSource: 'crawl', coordsAccuracyM: null, coordsOsm: null,
  mentionedPaths: [],
  hasLine: false,
  grade: null, gradeSource: null, graded: false, time: null, heightGain: null, isFullEntry: true, source: 'mountain-meanders', difficulty: null };

describe('ProvenanceNote', () => {
  it('claims a drawn line only for a guide route whose line was drawn', () => {
    render(ProvenanceNote, { route: { ...base, hasLine: true, source: 'openstreetmap' } });
    expect(screen.queryByTestId('line-provenance')).toBeNull();
  });
  it('says a drawn line follows the description and mapped paths, not that anyone walked it', () => {
    render(ProvenanceNote, { route: { ...base, hasLine: true } });
    expect(screen.getByTestId('line-provenance').textContent).toContain('Line drawn from the Mountain Meanders description and mapped paths.');
  });
  it("leaves a guide route's OSM line to the OSM facts", () => {
    const trail = { osmRelation: 1, difficulty: null, basis: 'osm', descentM: null, legs: [], sourceText: null, notes: [], links: [], lineFromOsm: true };
    render(ProvenanceNote, { route: { ...base, hasLine: true, trail } as never });
    expect(screen.queryByTestId('line-provenance')).toBeNull();
  });
  it("states a location taken from the route's own line", () => {
    render(ProvenanceNote, { route: { ...base, coordsSource: 'line' } });
    expect(screen.getByText("Location from the route's line.")).toBeTruthy();
  });
  it('states a crawl-sourced location', () => {
    render(ProvenanceNote, { route: { ...base, coordsSource: 'crawl' } });
    expect(screen.getByText('Location from the Mountain Meanders page.')).toBeTruthy();
  });

  it('states a curated location', () => {
    render(ProvenanceNote, { route: { ...base, coordsSource: 'curated' } });
    expect(screen.getByText('Location checked and corrected by hand.')).toBeTruthy();
  });

  it('states an osm-match location and names the matched feature', () => {
    render(ProvenanceNote, {
      route: { ...base, coordsSource: 'osm-match', coordsOsm: { type: 'node', id: 1, name: 'Blind Gully Ravine' } }
    });
    expect(screen.getByText('Location matched to “Blind Gully Ravine” in OpenStreetMap.')).toBeTruthy();
  });

  it('states an area-approx location with the rounded radius in km', () => {
    render(ProvenanceNote, { route: { ...base, coordsSource: 'area-approx', coordsAccuracyM: 3162 } });
    expect(
      screen.getByText('Approximate — somewhere within about 3.2 km of this point, averaged from other routes in this area.')
    ).toBeTruthy();
  });

  it('states that a null-source location was not recorded', () => {
    render(ProvenanceNote, { route: { ...base, coords: null, coordsSource: null } });
    expect(screen.getByText('Location not recorded.')).toBeTruthy();
  });

  it('states an area-approx location without a radius when accuracy is missing', () => {
    render(ProvenanceNote, { route: { ...base, coordsSource: 'area-approx', coordsAccuracyM: null } });
    expect(
      screen.getByText('Approximate — averaged from other routes in this area.')
    ).toBeTruthy();
    expect(screen.queryByText(/0\.0/)).toBeNull();
    expect(screen.queryByText(/within/)).toBeNull();
  });

  it('states an osm-match location without a name when coordsOsm is missing', () => {
    render(ProvenanceNote, { route: { ...base, coordsSource: 'osm-match', coordsOsm: null } });
    expect(screen.getByText('Location matched to a feature in OpenStreetMap.')).toBeTruthy();
    expect(screen.queryByText(/undefined/)).toBeNull();
  });
});

describe('how the line is known', () => {
  const entry = (overrides: Partial<RouteIndexEntry>): RouteIndexEntry => ({ ...base, ...overrides });

  it('says the line was drawn from the guide and from walking it', () => {
    render(ProvenanceNote, { route: entry({ hasLine: true }) });
    expect(screen.getByTestId('line-provenance').textContent).toMatch(
      /drawn from the Mountain Meanders description/i
    );
  });

  it('says nothing at all when there is no line', () => {
    // Most routes have none, and a sentence on each would be noise.
    render(ProvenanceNote, { route: entry({ hasLine: false }) });
    expect(screen.queryByTestId('line-provenance')).toBeNull();
  });
});
