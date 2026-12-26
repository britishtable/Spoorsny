<script lang="ts">
  /** What to say and who to call: where you are, the nearest shelter and way out, rescue. */
  import { onDestroy, tick as nextTick } from 'svelte';
  import { ageOf, declinationText, emergencyOpen, smsHref, toDMS } from '$lib/map/emergency';
  import { rescueAt } from '$lib/map/rescue';
  import { currentRegion, REGIONS, regionContaining } from '$lib/map/region';
  import type { EmergencyPlaces } from '$lib/map/view/emergency-places.svelte';
  import { EXIT_CAP_M, nearestOf, noneNear, SHELTER_CAP_M, type Nearest } from '$lib/map/ways-out';
  import { closeOnBack } from '$lib/native/back';
  import type { Fix } from '$lib/position/source';

  let { fix, recorded = false, places, regionId }: {
    fix: Fix | null;
    /**
     * The region whose rescue lines to give; null: outside every region (national lines only).
     * By default the one the position is in, and the map's only while there is no position.
     */
    regionId?: string | null;
    /** The position is the last breadcrumb point, not a live fix. */
    recorded?: boolean;
    /** The shelters and ways out around the position; null while unread, or outside every region. */
    places: EmergencyPlaces | null;
  } = $props();

  // A clock, so an open sheet's "2 min ago" keeps counting while no new fix arrives.
  let now = $state(Date.now());
  const tick = setInterval(() => (now = Date.now()), 30_000);
  onDestroy(() => clearInterval(tick));

  // "None near" is only said when every file there is to read was read.
  let known = (n: Nearest): Nearest => (n === 'none' && places?.partial ? null : n);
  let shelter = $derived(fix && places ? known(nearestOf(places.shelters, fix, SHELTER_CAP_M, 'shelters', places.walks)) : null);
  let exit = $derived(fix && places ? known(nearestOf(places.exits, fix, EXIT_CAP_M, 'exits', places.walks)) : null);
  let named = $derived([shelter, exit].some((n) => n && n !== 'none'));
  let age = $derived(fix ? ageOf(now - fix.at) : '');

  // Where the hiker is decides who to call: the position's region first, the map's when there is none.
  // A position outside every region never takes the map's region: a reader in Johannesburg must
  // not be given the Western Cape's rescue line.
  let where = $derived(regionId !== undefined ? regionId
    : fix ? regionContaining(fix.lon, fix.lat)?.id ?? null : $currentRegion.id);
  let rescue = $derived(rescueAt(where));
  let declination = $derived(REGIONS.find((r) => r.id === where)?.declination ?? null);

  let sheetEl = $state<HTMLElement>();
  // Focus goes into the sheet when it opens, and back where it was when it closes.
  let opener: Element | null = null;
  $effect(() => {
    if ($emergencyOpen) {
      opener = document.activeElement;
      void nextTick().then(() => sheetEl?.focus());
    } else if (opener instanceof HTMLElement && opener.isConnected) {
      opener.focus();
      opener = null;
    }
  });
  // The phone's Back closes the sheet, whatever page or map it is over.
  $effect(() => {
    if ($emergencyOpen) return closeOnBack(() => emergencyOpen.set(false));
  });
  function onkey(e: KeyboardEvent) {
    if (e.key === 'Escape' && $emergencyOpen) emergencyOpen.set(false);
  }
</script>

<svelte:window onkeydown={onkey} />

{#snippet line(what: string, n: Nearest, none: string)}
  {#if n === 'none'}
    <p>{none}</p>
  {:else if n}
    <p>{what}: <strong>{n.place.name}</strong> · {n.how} · {n.bearing}{#if n.place.note}<br /><span class="muted small">{n.place.note}</span>{/if}</p>
  {/if}
{/snippet}

{#if $emergencyOpen}
  <div class="scrim">
    <div class="sheet" role="dialog" aria-modal="true" aria-label="Emergency" tabindex="-1" bind:this={sheetEl}>
      <div class="head">
        <h2>Emergency</h2>
        <button type="button" class="close" aria-label="Close" onclick={() => emergencyOpen.set(false)}>
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" /></svg>
        </button>
      </div>

      <section>
        <h3>{recorded ? 'Last recorded position' : 'Where you are'}</h3>
        {#if fix}
          <p class="big">{fix.lat.toFixed(5)}, {fix.lon.toFixed(5)}</p>
          <p class="mono">{toDMS(fix.lat, fix.lon)}</p>
          <p class="muted">±{Math.round(fix.accuracy)} m · {age}</p>
          {#if recorded}<p class="muted small">Not a live fix: the GPS has not found you yet. Your last breadcrumb point, {age}.</p>{/if}
          <a class="sms" href={smsHref(fix, shelter && shelter !== 'none' ? { name: shelter.place.name, far: shelter.brief } : null, now)}>Send my location by SMS</a>
          <p class="muted small">Works with one bar of signal and no data.</p>
        {:else}
          <p class="muted">Finding your position… Stay where you can see the sky.</p>
        {/if}
      </section>

      <section>
        <h3>Call for help</h3>
        {#each rescue as set (set.country)}
          <!-- A region reaching into two countries names each; one country goes unnamed. -->
          {#if rescue.length > 1}<h4>{set.countryName}</h4>{/if}
          {#each set.lines as r (r.number)}
            <a class="call" href="tel:{r.number.replace(/\s/g, '')}">
              <!-- The number on a line of its own, never broken: it is read aloud and dialled by hand. -->
              <span class="num">{r.number}</span>{' '}<span class="who">{r.name}</span>
            </a>
          {/each}
          {#if set.note}<p class="muted small">{set.note}</p>{/if}
        {/each}
      </section>

      {#if shelter || exit}
        <section>
          <h3>Nearest shelter and way out</h3>
          {@render line('Shelter', shelter, noneNear('shelter', SHELTER_CAP_M))}
          {@render line('Way out', exit, noneNear('way out', EXIT_CAP_M))}
          {#if named}
            <p class="muted small">A bearing points straight at the place: check the map for cliffs and rivers in the way.</p>
            <p class="muted small">Bearings are true.{#if declination !== null}{' '}{declinationText(declination)}{/if}</p>
          {/if}
        </section>
      {/if}
    </div>
  </div>
{/if}

<style>
  .scrim { position: absolute; inset: 0; z-index: 6; background: rgb(12 20 16 / 0.35); display: flex; align-items: flex-end; justify-content: center; }
  .sheet:focus { outline: none; }
  .sheet {
    width: 100%; max-width: 30rem; max-height: 92%; overflow-y: auto; margin: 8px;
    background: var(--ks-surface, #fafaf7); color: var(--ks-ink, #1b2420); border-radius: 18px;
    padding: 0.4rem 1rem 1.1rem; box-shadow: 0 10px 30px rgb(12 20 16 / 0.3);
  }
  .head { display: flex; align-items: center; justify-content: space-between; padding-top: 0.4rem; }
  h2 { margin: 0; font-size: var(--ks-text-lg); color: var(--ks-danger-fill); }
  h4 { margin: 0.8rem 0 0; font-size: var(--ks-text-sm); font-weight: 700; color: var(--ks-ink, #1b2420); }
  h3 { margin: 0.9rem 0 0.3rem; font-size: var(--ks-text-xs); text-transform: uppercase; letter-spacing: 0.08em; color: var(--ks-muted, #5d6862); }
  p { margin: 0.2rem 0; font-size: var(--ks-text-sm); line-height: 1.4; }
  .big { font-size: var(--ks-text-xl); font-weight: 650; font-variant-numeric: tabular-nums; }
  .mono { font-variant-numeric: tabular-nums; }
  .muted { color: var(--ks-muted, #5d6862); }
  .small { font-size: var(--ks-text-xs); }
  .close { width: 44px; height: 44px; border: 0; border-radius: 50%; background: var(--ks-chip, #e9ece6); display: grid; place-items: center; }
  .sms, .call {
    display: flex; align-items: center; gap: 0.7rem; min-height: 48px; margin-top: 0.5rem; padding: 0 1rem;
    border-radius: 12px; text-decoration: none; font-weight: 650;
  }
  .sms { background: var(--ks-ink, #1b2420); color: #fff; justify-content: center; }
  .call { flex-direction: column; align-items: flex-start; justify-content: center; gap: 0.1rem; padding: 0.55rem 1rem; background: var(--ks-danger-tint); color: var(--ks-danger-ink); }
  .num { font-size: var(--ks-text-xl); line-height: 1.2; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .who { font-size: var(--ks-text-sm); font-weight: 500; }
</style>
