<script lang="ts">
  /** Whether the picture of a hike's map comes before its photos in friends' posts. For a hike with a line, where who sees it is chosen. */
  let { checked = $bindable() }: { checked: boolean } = $props();
  const uid = $props.id();
</script>

<div class="route-first">
  <label><span>Show the route first</span><input type="checkbox" role="switch" class="ks-switch" aria-describedby={uid} bind:checked /></label>
  <p id={uid}>Friends see the map before your photos.</p>
</div>

<style>
  .route-first { display: grid; justify-self: stretch; }
  label { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; font-weight: 600; }
  p { margin: 0; line-height: 1.4; font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
</style>
