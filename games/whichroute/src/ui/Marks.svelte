<script lang="ts">
  import { QUESTIONS } from '../engine/rules';
  /** A round at a glance: the points for each profile in a box. A box not reached yet is empty. */
  let { points }: { points: number[] } = $props();
</script>

<span class="marks" role="img" aria-label="{points.length} of {QUESTIONS} played, points {points.join(', ') || 'none yet'}">
  {#each Array(QUESTIONS) as _, i}<i class={['none', 'one', 'two'][points[i]] ?? ''}>{points[i] ?? ''}</i>{/each}
</span>

<style>
  .marks { display: inline-flex; gap: 5px; }
  i { width: 32px; height: 32px; border-radius: 7px; border: 2px solid var(--line); display: grid; place-items: center; font: 700 0.95rem/1 system-ui, sans-serif; }
  .none { background: var(--ink); border-color: var(--ink); color: #fff; }
  .one { background: var(--mark); border-color: var(--mark); }
  .two { background: var(--green); border-color: var(--green); color: #fff; }
</style>
