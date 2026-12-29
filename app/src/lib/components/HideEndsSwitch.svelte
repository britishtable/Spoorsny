<script lang="ts">
  /** Whether other people's line of a hike leaves off where it starts and ends. Off unless the hiker turns it on. */
  import { endsWords } from '$lib/tracks/hide-ends';
  let { checked = $bindable() }: { checked: boolean } = $props();
  const uid = $props.id();
</script>

<div class="hide-ends">
  <label><span>Hide where it starts and ends</span><input type="checkbox" role="switch" class="ks-switch" aria-describedby={uid} bind:checked /></label>
  <p id={uid}>{endsWords(checked)}</p>
</div>

<style>
  .hide-ends { display: grid; justify-self: stretch; }
  label { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; font-weight: 600; }
  p { margin: 0; line-height: 1.4; font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
</style>
