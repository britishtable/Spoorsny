<script lang="ts">
  import { content, loadView, regionLabel } from '../lib/content';
  import { km } from '../engine/rules';
  import Skyline from './Skyline.svelte';
  import Where from './Where.svelte';
  /** Every view with its answers on it, for whoever made them to look through. Not linked from the game. */
  let { region }: { region?: string } = $props();
  const views = $derived(content.views.filter((v) => !region || v.region === region));
</script>

<h1>{views.length} views{region ? `, ${regionLabel(region)}` : ''}</h1>
<p>{#each content.regions as r}<a href="#/all/{r.id}">{r.label}</a>{' '}{/each}</p>
<div class="grid">
  {#each views as e (e.id)}
    {#await loadView(e.id) then v}
      <figure>
        <Skyline view={v} mode="names" />
        <div class="map"><Where view={v} places={[...new Set([...v.choices, ...(v.find ?? [])])]} named answer={v.answer} /></div>
        <figcaption><b>{e.peak}</b> from {e.from}, {km(v.peaks[v.answer].km)}. Level {e.level}, {v.fov}° wide, heights ×{v.tall}{v.area ? `, ${v.area.name}` : ''}<br /><span class="muted">{e.id}</span></figcaption>
      </figure>
    {/await}
  {/each}
</div>

<style>
  h1, p { margin: 16px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 420px), 1fr)); gap: 20px; padding: 16px; }
  figure { margin: 0; } .map { width: 220px; } figcaption { font-size: 0.85rem; margin: 6px 0; }
</style>
