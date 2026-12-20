import { fromStore } from 'svelte/store';
import { base } from '$app/paths';
import type { GeoJSONSource } from 'maplibre-gl';
import type { DayCollection } from '$lib/data/multi-day';
import {
  dayBounds, dayLineFeatures, HIKE_ALL_SOURCE, HIKE_LINE_SOURCE, HIKE_POINT_SOURCE, hikeOverviewFeatures, hikePointFeatures
} from '$lib/map/multi-day-layer';
import { hikeDays, loadHikeDays, openHike } from '$lib/map/multi-day-state';
import { currentRegion } from '$lib/map/region';
import { selection } from '$lib/map/selection';
import type { MapHost } from './host';

/** Multi-day hikes: the ones listed, drawn whole, and the open one day by day. Call while MapView is being set up. */
export function hikesOn(host: MapHost, listed: () => { id: string; title: string }[]) {
  const opened = fromStore(openHike);
  const picked = fromStore(selection);
  const daysRead = fromStore(hikeDays);
  const region = fromStore(currentRegion);
  const NO_DAYS: DayCollection = { type: 'FeatureCollection', features: [] };

  /** The open hike, while the route it is stays selected: what the hike layers draw. */
  let shownHike = $derived(opened.current && opened.current.routeId === picked.current.selectedId ? opened.current : null);
  // The region's day lines (multi-day-state.ts), read when a hike opens or the purpose lists hikes.
  let regionDays = $derived(daysRead.current?.id === region.current.id ? daysRead.current.data : null);

  $effect(() => {
    const open = shownHike;
    const days = regionDays;
    if (!host.map || !host.loaded) return;
    if ((open || listed().length) && !days) void loadHikeDays(region.current.id, `${base}/data/multi-day-${region.current.id}.geojson`);
    const names = Object.fromEntries(listed().map((h) => [h.id, h.title]));
    (host.map.getSource(HIKE_ALL_SOURCE) as GeoJSONSource | undefined)?.setData(
      hikeOverviewFeatures(days ?? NO_DAYS, listed().map((h) => h.id), open?.routeId ?? null, names)
    );
    const all = days ?? NO_DAYS;
    const id = open?.routeId ?? null;
    (host.map.getSource(HIKE_LINE_SOURCE) as GeoJSONSource | undefined)?.setData(dayLineFeatures(all, id, open?.day ?? null));
    (host.map.getSource(HIKE_POINT_SOURCE) as GeoJSONSource | undefined)?.setData(hikePointFeatures(all, id, open?.hike ?? null));
  });

  // An opened hike is framed whole (all its days: a hike merged into an OSM route has its line in
  // several pieces, and the selection frames only one), a day chosen in the preview is framed, and
  // choosing the whole hike again frames all of it. Only a change moves the camera, as with a
  // selection (cameraFollowedId in routes.svelte.ts).
  let framedDay: string | null = null;
  $effect(() => {
    const open = shownHike;
    const days = regionDays;
    if (!host.map || !host.loaded) return;
    const key = open ? `${open.routeId}|${open.day ?? 'all'}` : null;
    if (key === framedDay) return;
    if (!open) { framedDay = null; return; }
    const mine = (days?.features ?? []).filter((f) => f.properties.routeId === open.routeId && (open.day === null || f.properties.day === open.day));
    if (!mine.length) return; // the lines are still on their way: framed when they land
    framedDay = key;
    host.map.fitBounds(dayBounds(mine.flatMap((f) => f.geometry.coordinates)), { padding: 64, maxZoom: 15 });
  });

  return {
    /** The open hike, or null. */
    get shown() { return shownHike; },
    /** The region's day lines, or null until they are read. */
    get days() { return regionDays; }
  };
}
