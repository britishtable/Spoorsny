<script lang="ts">
  // What the map's own data says about a route (scripts/route-summaries.ts), said as that.
  let { summary }: { summary: { text: string; basis: string } } = $props();
</script>

<div class="map-summary">
  <h3>Worked out from the map</h3>
  <p>{summary.text}</p>
  <p class="basis">{summary.basis}</p>
</div>

<style>
  .map-summary { margin: 0.75rem 0; }
  h3 { margin: 0 0 0.25rem; font-size: var(--ks-text-md); line-height: 1.25; }
  p { margin: 0; line-height: 1.5; }
  .basis { margin-top: 0.25rem; font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
</style>
