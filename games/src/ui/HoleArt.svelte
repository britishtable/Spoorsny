<script lang="ts">
  import { onMount } from 'svelte';
  import type { Hole } from '../content/types';
  import { loadGrid } from '../lib/content';
  import { drawHole } from '../lib/art';

  let { hole }: { hole: Hole } = $props();
  let canvas: HTMLCanvasElement;

  async function paint() {
    const g = await loadGrid(hole);
    if (canvas) drawHole(canvas, g, hole, { ink: '#6b4f33', path: '#6f4424', water: '#3f8cc4', start: '#2f5d4e', flag: '#f2c230' });
  }
  onMount(() => {
    const ro = new ResizeObserver(paint);
    ro.observe(canvas);
    return () => ro.disconnect();
  });
  $effect(() => { hole; paint(); });
</script>

<canvas bind:this={canvas} aria-hidden="true"></canvas>

<style>
  canvas { display: block; width: 100%; height: 100%; }
</style>
