<script lang="ts">
  import { terrain3d } from '$lib/map/terrain';
</script>

<button type="button" class="tool ks-control ks-hit" aria-label="3D" title="3D terrain" aria-pressed={$terrain3d} onclick={() => terrain3d.update((on) => !on)}>
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
    <path d="M3 18 9 8l4 6 3-4 5 8z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" />
  </svg>
  <span class="lbl" aria-hidden="true">3D</span>
</button>

<style>
  .tool {
    height: var(--ks-bar-h); min-width: var(--ks-bar-h); padding: 0 0.7rem; border-radius: 999px;
    display: inline-flex; align-items: center; gap: 0.3rem;
    font-size: var(--ks-text-sm); font-weight: 650;
  }
  .tool[aria-pressed='true'] { background: var(--ks-ink, #1b2420); color: #fff; }
</style>
