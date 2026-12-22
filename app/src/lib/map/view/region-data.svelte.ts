import { base } from '$app/paths';
import type { GeoJSONSource } from 'maplibre-gl';
import { trailheadFeatures, type TrailheadEntry } from '$lib/data/trailheads';
import type { Landmark } from '$lib/map/landmarks';
import type { PlaceEntry } from '$lib/map/places';
import { tripLabelPoints } from '$lib/map/network';
import { poiGateFilter } from '$lib/map/style';
import type { TrailNote } from '$lib/map/trail-notes';
import { trailNet, type TrailNet } from '$lib/map/trail-route';
import type { TripData } from './guide.svelte';
import type { MapHost } from './host';

/** The files that come with a region's map: its network, trip, notes, landmarks, places and ways out. */
export function regionDataOn(host: MapHost) {
  // The current region's whole network, so a tapped line is measured end to end.
  let network: { id: string; data: { features: never[] } } | null = null;

  // The trip as loaded, so a tapped day's whole line (not its tile piece) gives its end.
  // State, so a day being followed picks its line up again once the trip loads after a
  // region switch or a restart.
  let tripData = $state.raw<TripData | null>(null);

  // The same network made ready to route on, for Navigate here.
  let trailNetwork = $state.raw<{ id: string; net: TrailNet } | null>(null);
  async function loadNetwork(id: string): Promise<void> {
    try {
      if (network?.id !== id) {
        const res = await fetch(`${base}/data/network-${id}.geojson`);
        if (!res.ok) return;
        network = { id, data: await res.json() };
        trailNetwork = { id, net: trailNet(network.data as never) };
      }
    } catch {
      /* without it a tapped leg is measured as the piece under the finger, and Navigate here goes straight */
    }
  }

  // The trip's days plus a label point each (name, distance, climb).
  async function loadTrip(id: string): Promise<void> {
    try {
      const res = await fetch(`${base}/data/trip-${id}.geojson`);
      if (!res.ok || !host.map || host.region.id !== id) return;
      tripData = await res.json();
      (host.map.getSource('trip') as GeoJSONSource | undefined)?.setData(tripLabelPoints(tripData as never) as never);
    } catch {
      /* the day lines still draw from the style's own URL; only their labels are missing */
    }
  }

  // Sourced notes on the region's named OSM routes, from trail-notes-<region>.json (once per region).
  let trailNotes = $state.raw<{ id: string; list: TrailNote[] }>({ id: '', list: [] });
  async function loadTrailNotes(id: string): Promise<void> {
    if (trailNotes.id === id) return;
    try {
      const res = await fetch(`${base}/data/trail-notes-${id}.json`);
      trailNotes = { id, list: res.ok ? (await res.json()).trails : [] };
    } catch {
      /* the cards still show their facts; only the notes are missing */
    }
  }

  // What each landmark is, from landmarks-<region>.json (sourced text, loaded once per region).
  let landmarks = $state.raw<{ id: string; list: Landmark[] }>({ id: '', list: [] });
  async function loadLandmarks(id: string): Promise<void> {
    try {
      if (landmarks.id !== id) {
        const res = await fetch(`${base}/data/landmarks-${id}.json`);
        landmarks = { id, list: res.ok ? (await res.json()).landmarks : [] };
      }
      if (!host.map || host.region.id !== id) return;
      (host.map.getSource('landmarks') as GeoJSONSource | undefined)?.setData({
        type: 'FeatureCollection',
        features: landmarks.list.map((l) => ({
          type: 'Feature', properties: { name: l.name, kind: l.kind },
          geometry: { type: 'Point', coordinates: [l.lon, l.lat] }
        }))
      });
      // The tiles' gates a park gate draws are not drawn again under "Gates and stiles".
      const drawn = landmarks.list.flatMap((l) => (l.kind === 'park-gate' && l.osmName ? [l.osmName] : []));
      for (const id of ['pois-gate', 'pois-gate-dot']) if (host.map.getLayer(id)) host.map.setFilter(id, poiGateFilter(drawn));
    } catch {
      landmarks = { id, list: [] };
    }
  }

  // What each park, forest, garden and reserve is, from places-<region>.json (once per region).
  let places = $state.raw<{ id: string; list: PlaceEntry[] }>({ id: '', list: [] });
  async function loadPlaces(id: string): Promise<void> {
    if (places.id === id) return;
    try {
      const res = await fetch(`${base}/data/places-${id}.json`);
      places = { id, list: res.ok ? ((await res.json()).places ?? []) : [] };
    } catch {
      /* a tapped place still says its name and kind */
    }
  }

  // Where hikes start, from trailheads-<region>.json; its points go on the map as the landmarks do.
  let trailheads = $state.raw<{ id: string; list: TrailheadEntry[] }>({ id: '', list: [] });
  async function loadTrailheads(id: string): Promise<void> {
    try {
      if (trailheads.id !== id) {
        const res = await fetch(`${base}/data/trailheads-${id}.json`);
        trailheads = { id, list: res.ok ? ((await res.json()).trailheads ?? []) : [] };
      }
      if (!host.map || host.region.id !== id) return;
      (host.map.getSource('trailheads') as GeoJSONSource | undefined)?.setData(trailheadFeatures(trailheads.list));
    } catch {
      trailheads = { id: '', list: [] };
    }
  }

  // Ways out and extra shelters for the emergency sheet, per region.
  let exits = $state.raw<{ id: string; exits: { name: string; lon: number; lat: number; note?: string }[]; shelters: { name: string; lon: number; lat: number }[] }>(
    { id: '', exits: [], shelters: [] });
  async function loadExits(id: string): Promise<void> {
    try {
      const res = await fetch(`${base}/data/exits-${id}.json`);
      if (res.ok) exits = { id, ...(await res.json()) };
    } catch {
      /* the sheet still shows position and rescue numbers */
    }
  }

  return {
    get network() { return network; },
    get trailNetwork() { return trailNetwork; },
    get trip() { return tripData; },
    get trailNotes() { return trailNotes; },
    get landmarks() { return landmarks; },
    get exits() { return exits; },
    get places() { return places; },
    get trailheads() { return trailheads; },
    load(id: string): void {
      void loadNetwork(id);
      void loadTrailNotes(id);
      void loadTrip(id);
      void loadLandmarks(id);
      void loadExits(id);
      void loadPlaces(id);
      void loadTrailheads(id);
    }
  };
}
