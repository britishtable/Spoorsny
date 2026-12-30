<!-- app/src/lib/components/EstimateNote.svelte -->
<script lang="ts">
  /** What kind of time an estimate is, in sight of a touch screen, with how it is reckoned a tap away. */
  let { note }: { note: string } = $props();
</script>

<details class="estimate-note">
  <summary>A typical time with stops. Slow or large groups take longer.</summary>
  <p>{note}</p>
</details>

<style>
  details { font-size: var(--ks-text-sm); line-height: 1.4; color: var(--ks-page-muted); }
  summary { display: flex; align-items: center; gap: 0.5rem; min-height: 44px; }
  summary::-webkit-details-marker { display: none; }
  summary::after { content: '▾'; }
  details[open] > summary::after { content: '▴'; }
  p { margin: 0.35rem 0 0.4rem; max-width: 68ch; }
</style>
