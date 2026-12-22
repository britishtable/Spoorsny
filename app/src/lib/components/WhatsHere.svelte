<script lang="ts">
  /** "What's here?": one row for each thing a tap reached, in the panel while no card is open. */
  import { infoCard } from '$lib/map/info-card';
  import { placeKindLabel, type PlaceHit } from '$lib/map/places';
  import { KIND_LABEL, type TapHit } from '$lib/map/tap-pick';
  import { whatsHere } from '$lib/map/whats-here';

  const close = () => whatsHere.set(null);

  /** Kind, name and one fact. A place says its own kind word, which its fact would only repeat. */
  function row(hit: TapHit): string {
    const place = hit.kind === 'place' ? (hit.data as PlaceHit) : null;
    const kind = !place ? KIND_LABEL[hit.kind] : place.kind === 'garden' ? 'Garden' : placeKindLabel(place.kind);
    return [kind, hit.name === kind ? '' : hit.name, place ? '' : hit.fact].filter(Boolean).join(' · ');
  }

  // The phone's Back closes the list; with a card over it, Back is the card's.
  $effect(() => {
    const back = (e: Event) => {
      if (!e.defaultPrevented && $whatsHere && !$infoCard) {
        e.preventDefault();
        close();
      }
    };
    window.addEventListener('kaapspoor:back', back);
    return () => window.removeEventListener('kaapspoor:back', back);
  });
</script>

{#if $whatsHere && !$infoCard}
  {@const list = $whatsHere}
  <section class="whats-here" aria-label="What's here?">
    <div class="head">
      <h2>What's here?</h2>
      <button type="button" class="ks-btn ks-btn-quiet ks-btn-small" onclick={close}>Close</button>
    </div>
    <ul>
      {#each list.hits as hit (hit.key)}
        <li>
          <button type="button" class="ks-btn ks-btn-wide row" data-testid="whats-here-row" onclick={() => list.open(hit, list.at)}>{row(hit)}</button>
        </li>
      {/each}
    </ul>
  </section>
{/if}

<style>
  .whats-here { padding: 0 var(--ks-inset, 0.5rem) 0.75rem; }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; }
  h2 { margin: 0; font-size: var(--ks-text-lg); font-weight: 650; }
  ul { display: flex; flex-direction: column; gap: 0.5rem; margin: 0.5rem 0 0; padding: 0; list-style: none; }
  /* A long name wraps: the row grows, its words from the left. */
  .row { min-height: 44px; padding: 0.5rem 1rem; justify-content: flex-start; border-radius: var(--ks-radius-row); text-align: left; font-size: var(--ks-text-sm); }
</style>
