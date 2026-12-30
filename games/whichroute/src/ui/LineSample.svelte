<script lang="ts">
  import { STYLES } from '../lib/words';
  /** A short piece of a line as the map draws it: its colour and its dashes. */
  let { i }: { i: number } = $props();
</script>

<svg viewBox="0 0 44 10" aria-hidden="true"><path d="M2 5h40" fill="none" stroke={STYLES[i].color} stroke-width="4.5" stroke-dasharray={STYLES[i].svg || undefined} /></svg>

<style>
  svg { width: 40px; height: 9px; display: block; }
</style>
