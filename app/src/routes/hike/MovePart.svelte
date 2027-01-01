<script lang="ts">
  /**
   * Moves where a hike starts and ends on its recording: two handles on a map and on the height graph, and what the hike
   * then comes to. The only page that reads the whole recording, and it shows that to nobody but the hiker: it
   * makes nothing that leaves the phone.
   */
  import { onMount } from 'svelte';
  import CardBody from '$lib/components/CardBody.svelte';
  import LocatorMap from '$lib/components/LocatorMap.svelte';
  import PartGraph, { moved as movedTo, type Handle } from '$lib/components/PartGraph.svelte';
  import type { Hike, PartEnds } from '$lib/data/types';
  import { movePart, partFields } from '$lib/hike/move-part';
  import { hikeName } from '$lib/journal/store';
  import type { Chip } from '$lib/map/info-card';
  import { formatDistance } from '$lib/map/profile';
  import { formatDuration } from '$lib/map/trip-progress';
  import type { TrackPt } from '$lib/tracks/gpx';
  import { canMovePart, cutTo, endsAt, placeNear, placesAt, placesOf, samePart } from '$lib/tracks/part';
  import { walkedOf, type WholeLine } from '$lib/tracks/store';

  let { hike, line, onclose }: { hike: Hike; line: WholeLine; onclose: () => void } = $props();

  // Marks can be set only on a line whose times run on: on any other, an end could be wider than where its handle is.
  let places = $derived(canMovePart(line.segments) ? placesOf(line.segments) : []);
  let heights = $derived(walkedOf(line).stretches.flatMap((s) => s.heights));
  let marks = $derived<PartEnds>({ from: line.part?.from ?? null, to: line.part?.to ?? null });
  /** Where the hiker has put them; null until a handle moves, and the handles are then at the marks, whoever moves those. */
  let chosen = $state.raw<PartEnds | null>(null);
  let ends = $derived(chosen ?? marks);
  let at = $derived(placesAt(places, ends));
  let changed = $derived(!samePart(ends, marks));

  function put(first: number, last: number): void {
    if (!places.length) return;
    const next = endsAt(places, first, last);
    const [now, home] = [placesAt(places, next), placesAt(places, marks)];
    // A mark may be between two places, as where a hike was said to have ended. Its handle left there, or brought back, it is
    // that very mark: only the side that moved moves the start or the finish.
    chosen = { from: now.first === home.first ? marks.from : next.from, to: now.last === home.last ? marks.to : next.to };
  }
  function dropped(which: Handle, where: [number, number]): void {
    if (places.length) put(...movedTo(which, placeNear(places, where, which === 'start' ? at.first : at.last), at.first, at.last));
  }

  const ground = (segments: TrackPt[][]) => segments.filter((s) => s.length > 1).map((s) => s.map((p): [number, number] => [p[0], p[1]]));
  let whole = $derived(ground(line.segments));
  let middle = $derived.by(() => {
    let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const { at: [lon, lat] } of places) [w, s, e, n] = [Math.min(w, lon), Math.min(s, lat), Math.max(e, lon), Math.max(n, lat)];
    return { lon: (w + e) / 2, lat: (s + n) / 2, zoom: 13 };
  });
  let handles = $derived(places.length ? [{ id: 'start' as const, at: places[at.first].at }, { id: 'end' as const, at: places[at.last].at }] : []);

  /** What the hike comes to with these ends: the very fields that are saved. And its line, as it is cut. */
  function comesTo(): { chips: Chip[]; track: [number, number][][] } {
    const track = ground(cutTo({ segments: line.segments }, ends).segments);
    const f = hike.line && partFields({ ...hike, line: hike.line }, line, { ...ends, movedAt: 0 });
    if (!f) return { chips: [{ label: 'Distance', value: '—' }, { label: 'Time', value: '—' }], track };
    const time = (iso: string | null, own: number | null | undefined) => (iso === null ? (own ?? 0) : Date.parse(iso));
    const elapsedS = Math.round((time(f.finishedAt, f.line?.endedAt) - time(f.startedAt, f.line?.startedAt)) / 1000);
    return {
      chips: [
        { label: 'Distance', value: formatDistance(f.distanceM!) },
        ...(f.ascentM === null ? [] : [{ label: 'Climb', value: `${f.ascentM} m` }]),
        { label: 'Time', value: formatDuration(elapsedS) }
      ],
      track
    };
  }
  const EVERY_MS = 150;
  let shown = $state.raw(comesTo());
  let measuredAt = performance.now();
  // Measuring a long recording takes a moment: not at every step of a handle, but always once it has stopped.
  $effect(() => {
    void [ends, line, hike];
    const measure = () => {
      measuredAt = performance.now();
      shown = comesTo();
    };
    const timer = setTimeout(measure, Math.max(0, measuredAt + EVERY_MS - performance.now()));
    return () => clearTimeout(timer);
  });

  let intro: HTMLParagraphElement;
  onMount(() => intro.focus());

  let saving = $state(false);
  let problem = $state<string | null>(null);
  async function save(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (saving || !changed) return;
    saving = true;
    problem = null;
    try {
      await movePart(hike.id, ends);
      onclose();
    } catch (err) {
      console.warn('hike: move start or end', err);
      problem = "Couldn't move the start or end. Try again.";
    } finally {
      saving = false;
    }
  }
</script>

<form aria-label="Move start or end" onsubmit={save}>
  <p bind:this={intro} tabindex="-1">Drag the two handles to where your hike started and ended. What is outside them is kept, and only you can see it.</p>
  {#if places.length}
    <LocatorMap coords={middle} title={hikeName(hike)} routeId="" lines={{ track: shown.track, route: whole }} {handles} onhandle={dropped} />
    <PartGraph {places} {heights} first={at.first} last={at.last} onmove={put} />
  {/if}
  <CardBody card={{ title: '', chips: shown.chips }} short />
  {#if problem}<p class="error" role="alert">{problem}</p>{/if}
  <div class="pair">
    <button type="button" class="ks-btn ks-btn-quiet" disabled={saving} onclick={onclose}>Cancel</button>
    <button type="submit" class="ks-btn ks-btn-primary" disabled={saving || !changed}>{saving ? 'Saving…' : 'Save'}</button>
  </div>
</form>

<style>
  /* One column that a long line cannot widen past the phone. */
  form { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.6rem; margin: 0.5rem 0; }
  p { margin: 0; font-size: var(--ks-text-sm); line-height: 1.4; color: var(--ks-page-muted); }
  /* Focused so that it is read first, not to be used. */
  p:focus { outline: none; }
  .error { font-size: inherit; color: var(--ks-error); }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; margin-top: 0.4rem; }
</style>
