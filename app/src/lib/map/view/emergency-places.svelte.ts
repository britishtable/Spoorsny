import { untrack } from 'svelte';
import { base } from '$app/paths';
import { currentRegion, isInRegion, REGIONS, type Region } from '$lib/map/region';
import { trailNetSteps, type NetworkFile, type TrailNet } from '$lib/map/trail-route';
import { EXIT_CAP_M, inSlices, walkSteps, type Place, type Walks } from '$lib/map/ways-out';
import { get } from 'svelte/store';

type LL = { lon: number; lat: number };
interface ExitsFile { exits: Place[]; shelters: Place[] }

/** What the emergency sheet may name around a position. */
export interface EmergencyPlaces {
  shelters: Place[];
  exits: Place[];
  /** Undefined while they are being measured, null when they cannot be. */
  walks: Walks | null | undefined;
  /** A neighbouring region's file could not be read, so "none near" cannot be said. */
  partial: boolean;
}

// Kept once read, so a sheet opened after the signal has gone still has them.
const files = new Map<string, ExitsFile>();

/** A region's ways out and shelters, or null when they cannot be read. */
export async function loadExits(id: string): Promise<ExitsFile | null> {
  const have = files.get(id);
  if (have) return have;
  try {
    const res = await fetch(`${base}/data/exits-${id}.json`);
    if (!res.ok) return null;
    const body = await res.json();
    const file = { exits: body.exits ?? [], shelters: body.shelters ?? [] };
    files.set(id, file);
    return file;
  } catch {
    return null;
  }
}

/** Reads what the sheet needs in a region and next to it, for a sheet opened with the signal gone. */
export async function readAhead(id: string): Promise<void> {
  const here = REGIONS.find((r) => r.id === id);
  if (here) await Promise.all(REGIONS.filter((r) => near(r, here.bbox)).map((r) => loadExits(r.id)));
}

/** Whether a region's box comes within the furthest way out the sheet names of another box. */
function near(r: Region, to: Region['bbox']): boolean {
  const lat = EXIT_CAP_M / 111_195;
  const lon = lat / Math.cos((to.south * Math.PI) / 180);
  const b = r.bbox;
  return to.east >= b.west - lon && to.west <= b.east + lon && to.north >= b.south - lat && to.south <= b.north + lat;
}

/**
 * The regions whose places count at a position: those it is in, the one on the map first, then those
 * next to them. At a region's edge the nearest way out can be in the next one. None outside every region.
 */
export function regionsAround(p: LL, current: Region = get(currentRegion)): { inside: Region[]; beside: Region[] } {
  const inside = REGIONS.filter((r) => isInRegion(p, r)).sort((a, b) => Number(b.id === current.id) - Number(a.id === current.id));
  return { inside, beside: inside.length ? REGIONS.filter((r) => !inside.includes(r) && near(r, { west: p.lon, east: p.lon, south: p.lat, north: p.lat })) : [] };
}

/**
 * The places around the hiker while the sheet is open, and the walks to them once they are measured.
 * `ready` is the network the map has already read, so that it is not read and joined up again.
 */
export function emergencyPlacesOn(at: {
  readonly open: boolean;
  readonly fix: LL | null;
  readonly ready?: { id: string; net: TrailNet } | null;
}) {
  let around = $derived(at.open && at.fix ? regionsAround(at.fix) : null);
  let inside = $derived(around?.inside.map((r) => r.id).join() ?? '');
  let beside = $derived(around?.beside.map((r) => r.id).join() ?? '');
  let key = $derived(inside && `${inside}|${beside}`);
  let read = $state.raw<{ key: string; places: EmergencyPlaces } | null>(null);

  $effect(() => {
    if (!key) return;
    const mine = key;
    // Shut and opened again in the same place: what was measured still holds.
    if (untrack(() => read?.key === mine && read.places.walks && !read.places.partial)) return;
    let gone = false;
    void (async () => {
      const [own, next] = [inside.split(','), beside ? beside.split(',') : []];
      const all = await Promise.all([...own, ...next].map(loadExits));
      if (gone || all.slice(0, own.length).every((f) => !f)) return;
      const got = all.filter((f) => f !== null);
      // Where two regions overlap, both may list one place.
      const once = (list: Place[]) => list.filter((p, i) => list.findIndex((q) => q.lon === p.lon && q.lat === p.lat) === i);
      const found = { shelters: once(got.flatMap((f) => f.shelters)), exits: once(got.flatMap((f) => f.exits)), partial: got.length < all.length };
      read = { key: mine, places: { ...found, walks: undefined } };
      let walks: Walks | null = null;
      try {
        // The sheet is drawn before the measuring starts.
        await new Promise((next) => setTimeout(next, 0));
        const ready = untrack(() => at.ready);
        const net = own.length === 1 && ready?.id === own[0] ? ready.net : await readNet(own, () => gone);
        walks = net && !gone ? await inSlices(walkSteps(net, found.shelters, found.exits), () => gone) : null;
      } catch (e) {
        console.warn('emergency: the walks could not be measured', e);
      }
      if (!gone) read = { key: mine, places: { ...found, walks } };
    })();
    return () => { gone = true; };
  });

  return {
    /** Null until the files are read, and outside every region. */
    get places() { return read && read.key === key ? read.places : null; }
  };
}

async function readNet(ids: string[], cancelled: () => boolean): Promise<TrailNet | null> {
  const features: NetworkFile['features'] = [];
  for (const id of ids) {
    const res = await fetch(`${base}/data/network-${id}.geojson`);
    if (!res.ok) throw new Error(`HTTP ${res.status} for the ${id} network`);
    features.push(...((await res.json()) as NetworkFile).features);
  }
  return inSlices(trailNetSteps({ features }), cancelled);
}
