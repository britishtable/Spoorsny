import { untrack } from 'svelte';
import { derived as derivedStore, fromStore } from 'svelte/store';
import type { GeoJSONSource } from 'maplibre-gl';
import { emergencyOpen } from '$lib/map/emergency';
import { guidance } from '$lib/map/guidance';
import { POSITION_SOURCE, positionFeatures } from '$lib/map/position-layer';
import { batterySaver } from '$lib/map/power';
import { currentRegion } from '$lib/map/region';
import { EMIT_MS, SAVER_EMIT_MS, facing, startFacing } from '$lib/position/heading';
import { livePosition, startLive, stopLive } from '$lib/position/live';
import type { MapHost } from './host';

/** The hiker's dot, the GPS watch behind it, and the camera following it. Call while MapView is being set up. */
export function locateOn(host: MapHost) {
  const live = fromStore(livePosition);
  const guide = fromStore(guidance);
  const emergency = fromStore(emergencyOpen);
  const saver = fromStore(batterySaver);
  const region = fromStore(currentRegion);
  const heading = fromStore(facing);

  // Where am I. The watch runs only between the hiker's taps; the camera follows
  // the dot until the hiker drags the map, and a tap then brings it back.
  let liveToken: symbol | null = null;
  let following = $state(false);
  let centred = false;

  // GPS that guidance or the emergency sheet switched on is theirs: it stays on while one of
  // them needs it (also after coming back from Settings, which unmounts the map) and goes off
  // after, unless the hiker has since tapped Locate and made it theirs.
  let autoLive = false;
  $effect(() => {
    const needed = !!guide.current || emergency.current;
    const on = live.current.on;
    if (needed && !on) {
      liveToken = startLive();
      autoLive = true;
    } else if (!needed && on && autoLive) {
      stopLive(liveToken ?? undefined);
      liveToken = null;
      autoLive = false;
    }
  });
  // The saver also reaches a live watch already running (its interval is set at start), and
  // draws the map at one pixel per CSS pixel: a third to a ninth of the GPU work on a phone.
  let saverSeen: boolean | null = null;
  $effect(() => {
    const on = saver.current;
    // Untracked: setting it resizes the map, which fires 'moveend' there and then, and
    // everything those handlers read (the selection, the entered area) would become this
    // effect's to run again on: a resize and a redraw on every hover.
    if (host.map && host.loaded) untrack(() => host.map!.setPixelRatio(on ? 1 : (globalThis.devicePixelRatio || 1)));
    const changed = saverSeen !== null && saverSeen !== on;
    saverSeen = on;
    if (changed && untrack(() => live.current.on)) {
      stopLive(liveToken ?? undefined);
      liveToken = startLive();
    }
  });

  // Which way the phone faces: while the GPS is on and the app is in front (startFacing watches
  // that). Battery saver keeps it, redrawn less often: a long day is when it is needed most.
  // Derived stores, so a new fix does not restart it: the travel direction needs the fixes.
  const liveOn = derivedStore(livePosition, (p) => p.on);
  const liveNow = fromStore(liveOn);
  const liveFix = derivedStore(livePosition, (p) => p.fix);
  $effect(() => {
    if (!liveNow.current) return;
    return startFacing({ declination: region.current.declination, fixes: liveFix, emitMs: saver.current ? SAVER_EMIT_MS : EMIT_MS });
  });

  function toggleLocate(): void {
    // Tapping Locate makes the GPS the hiker's: guidance ending no longer switches it off.
    autoLive = false;
    if (live.current.on && following) {
      stopLive(liveToken ?? undefined);
      liveToken = null;
      following = false;
      return;
    }
    if (!live.current.on) {
      liveToken = startLive();
      centred = false;
    }
    following = true;
    const fix = live.current.fix;
    if (fix && host.map) host.map.easeTo({ center: [fix.lon, fix.lat], zoom: Math.max(host.map.getZoom(), 14) });
  }

  // The dot and its cone: apart from the camera below, which must not ease on every compass turn.
  $effect(() => {
    const fix = live.current.fix;
    const f = heading.current;
    if (!host.map || !host.loaded) return;
    (host.map.getSource(POSITION_SOURCE) as GeoJSONSource | undefined)?.setData(positionFeatures(fix, f));
  });
  $effect(() => {
    const fix = live.current.fix;
    if (!host.map || !host.loaded) return;
    if (!fix || !following) return;
    if (!centred) {
      centred = true;
      host.map.easeTo({ center: [fix.lon, fix.lat], zoom: Math.max(host.map.getZoom(), 14) });
    } else {
      host.map.easeTo({ center: [fix.lon, fix.lat] });
    }
  });

  return {
    get following() { return following; },
    /** The camera belongs to the hiker, or to what was just shown, until Locate is tapped again. */
    letGo(): void { following = false; },
    toggleLocate,
    /** MapView is going: a watch it started goes with it. */
    stop(): void { if (liveToken) stopLive(liveToken); }
  };
}
