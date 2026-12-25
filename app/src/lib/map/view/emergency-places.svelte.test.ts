import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { regionById } from '$lib/map/region';
import { emergencyPlacesOn, regionsAround } from './emergency-places.svelte';

afterEach(() => vi.unstubAllGlobals());

describe('regionsAround', () => {
  it('is the region a position is in, and those its nearest way out could be in', () => {
    // Bainskloof: in the Winelands and in the Hex River box; the one on the map leads.
    const p = { lon: 19.2, lat: -33.6 };
    expect(regionsAround(p, regionById('hex-river')).inside.map((r) => r.id)).toEqual(['hex-river', 'cape-winelands']);
    expect(regionsAround(p, regionById('cape-winelands')).inside.map((r) => r.id)).toEqual(['cape-winelands', 'hex-river']);
    // The south of the Winelands: the Overberg begins just over the edge.
    expect(regionsAround({ lon: 19.0, lat: -34.1 }, regionById('cape-winelands')).beside.map((r) => r.id)).toContain('overberg');
  });
  it('counts a neighbour whose box is within 25 km, and no farther', () => {
    const beside = (lon: number, lat: number) => regionsAround({ lon, lat }, regionById('kzn-midlands')).beside.map((r) => r.id);
    expect(beside(30.45, -29.66)).toEqual(['durban']);
    expect(beside(29.96, -29.5)).toEqual(['drakensberg-south']);
    // The Northern Drakensberg is 32 km from the Midlands' nearest edge.
    expect(beside(29.96, -29.21)).toEqual(['drakensberg-south']);
  });
  it('reads the next map along the coast from Durban to the Kei, where the boxes meet', () => {
    const beside = (id: string, lon: number, lat: number) => {
      const { inside, beside } = regionsAround({ lon, lat }, regionById(id));
      expect(inside.map((r) => r.id), `${lat}`).toEqual([id]);
      return beside.map((r) => r.id);
    };
    // Umkomaas, and Isipingo on the other side of the edge at 29.95 S.
    expect(beside('kzn-south-coast', 30.8, -30.2)).toEqual([]);
    expect(beside('kzn-south-coast', 30.88, -30.05)).toEqual(['durban']);
    expect(beside('durban', 30.92, -29.94)).toContain('kzn-south-coast');
    // Port Edward and the Mtentu, either side of 31.10 S.
    expect(beside('kzn-south-coast', 30.2, -31.05)).toEqual(['pondoland']);
    expect(beside('pondoland', 30.05, -31.24)).toEqual(['kzn-south-coast']);
    // Hluleka and Port St Johns, either side of 31.75 S.
    expect(beside('wild-coast', 29.3, -31.82)).toEqual(['pondoland']);
    expect(beside('pondoland', 29.53, -31.63)).toEqual(['wild-coast']);
    expect(beside('wild-coast', 28.83, -32.3)).toEqual([]);
  });
  it('is nothing outside every region, however near one is', () => {
    expect(regionsAround({ lon: 28.05, lat: -26.2 }, regionById('cape-town'))).toEqual({ inside: [], beside: [] });
  });
});

describe('emergencyPlacesOn', () => {
  it('gives the places at once and the walks when they are measured, from the files the app carries', async () => {
    const fix = { lon: 28.6, lat: -28.5 };
    const line = { properties: { basis: 'osm' }, geometry: { type: 'LineString', coordinates: [[28.6, -28.5], [28.62, -28.5]] } };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('exits-golden-gate.json')) return new Response(JSON.stringify({ exits: [{ name: 'Camp', lon: 28.62, lat: -28.5 }], shelters: [] }));
      if (url.endsWith('network-golden-gate.geojson')) return new Response(JSON.stringify({ features: [line] }));
      return new Response('', { status: 404 });
    }));
    const seen: string[] = [];
    let on!: ReturnType<typeof emergencyPlacesOn>;
    const stop = $effect.root(() => {
      on = emergencyPlacesOn({ open: true, fix });
      $effect(() => { seen.push(on.places ? (on.places.walks ? 'measured' : 'measuring') : 'reading'); });
    });
    flushSync();
    await vi.waitFor(() => expect(on.places?.walks).toBeTruthy());
    flushSync();
    expect(seen).toEqual(['reading', 'measuring', 'measured']);
    expect(on.places!.exits.map((p) => p.name)).toEqual(['Camp']);
    stop();
  });
});
