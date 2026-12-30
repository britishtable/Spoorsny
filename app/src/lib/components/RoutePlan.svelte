<!-- app/src/lib/components/RoutePlan.svelte -->
<script lang="ts">
  /**
   * The day the reader is planning: how they get in, what they came for, how
   * they get out — and what that adds up to.
   *
   * This component RESOLVES NOTHING. It reports a wish upward and re-renders
   * from whatever legal plan comes back, so the rule that a main drives its
   * approaches lives in one place (plan.ts) rather than being re-implemented
   * against the DOM.
   */
  import { assemble, planStats, type PlanChoice, type PlanSegment, type ResolvedPlan }
    from '$lib/data/plan';

  import { estimatedTime, estimateNote } from '$lib/data/estimate';
  import EstimateNote from './EstimateNote.svelte';
  import { kmOf, lengthOf } from '$lib/data/line-words';
  import { wholeWalk } from '$lib/data/whole-walk';
  import type { RouteShape } from '$lib/hike/shape';

  /**
   * `estimate`: no source gives the route a time, so the plan's figures carry one, for ground as `rough` as the route.
   * `note`: the plan's line is not the whole walk (`planNote`), which is said, and it is given no time.
   * `shape`: walked there and back, the totals are of both ways; the rows and the profile stay one way of it, out or (reversed) back.
   */
  let { plan, onchange, estimate = false, rough = null, note = null, shape }:
    { plan: ResolvedPlan; onchange: (c: PlanChoice) => void; estimate?: boolean; rough?: number | null; note?: string | null; shape?: RouteShape } = $props();

  // Reversed, the walk starts where the exit is drawn. The DATA keeps its
  // canonical labels; only these words flip.
  const LABELS = { approach: 'Approach', main: 'Main', exit: 'Exit' };
  const REVERSED_LABELS = { approach: 'Finish', main: 'Main', exit: 'Start' };
  let labels = $derived(plan.choice.reversed ? REVERSED_LABELS : LABELS);

  let rows = $derived.by(() => {
    const built = (
      [
        ['approach', plan.approaches],
        ['main', plan.mains],
        ['exit', plan.exits]
      ] as const
    )
      .map(([role, options]) => ({
        role,
        options,
        chosen: options.find((o) => o.segmentId === plan.choice[role]) ?? null
      }))
      .filter((row) => row.options.length > 0);
    // Reversed, the walk BEGINS at the exit. The rows are stacked in walking
    // order so they line up with the profile beneath — which always runs
    // start to finish — so reversing the labels without reversing the order
    // would break the alignment that put them in this order to begin with.
    return plan.choice.reversed ? [...built].reverse() : built;
  });

  let back = $derived(shape === 'out-and-back');
  let total = $derived(wholeWalk(planStats(assemble(plan.chosen, plan.choice.reversed)), shape));
  let time = $derived(estimate && !note ? estimatedTime(total, rough) : null);

  const km = (m: number) => `${(m / 1000).toFixed(1)} km`;

  function statsFor(segment: PlanSegment) {
    return planStats(assemble([segment], plan.choice.reversed));
  }

  function pick(role: 'approach' | 'main' | 'exit', segmentId: string) {
    onchange({ ...plan.choice, [role]: segmentId });
  }
</script>

{#if plan.choice.main}
  <section class="plan">
    {#if note}<p class="pieces">{note}</p>{/if}
    <header>
      <span class="total">{kmOf(total.distanceM, lengthOf({ shape }))}</span>
      {#if total.ascentM !== null}<span class="total">↑ {Math.round(total.ascentM)} m</span>{/if}
      {#if total.descentM !== null}<span class="total">↓ {Math.round(total.descentM)} m</span>{/if}
      {#if time}<span class="total estimate" title={estimateNote(rough, back)}>{time}</span>{/if}
      <button type="button" onclick={() => onchange({ ...plan.choice, reversed: !plan.choice.reversed })}>
        ⇄ reverse
      </button>
    </header>
    {#if time}<EstimateNote note={estimateNote(rough, back)} />{/if}
    {#if back}<p class="pieces way-out">These figures are for the whole walk, there and back the same way. The line and the profile below are one way of it only.</p>{/if}

    <ul>
      {#each rows as row (row.role)}
        <li>
          <span class="role">{labels[row.role]}</span>
          {#if row.options.length > 1}
            <select
              aria-label={labels[row.role]}
              value={plan.choice[row.role]}
              onchange={(e) => pick(row.role, e.currentTarget.value)}
            >
              {#each row.options as option (option.segmentId)}
                <option value={option.segmentId}>{option.name ?? row.role}</option>
              {/each}
            </select>
          {:else}
            <!-- A name that is only the role ("Main" beside "Main") is said once, by the label. -->
            {@const name = row.chosen?.name ?? null}
            <span class="name">{name && name.toLowerCase() !== labels[row.role].toLowerCase() ? name : ''}</span>
          {/if}
          {#if row.chosen}
            {@const s = statsFor(row.chosen)}
            <span class="figures">
              {km(s.distanceM)}
              {#if s.ascentM !== null}↑ {Math.round(s.ascentM)} m{/if}
              {#if s.descentM !== null}↓ {Math.round(s.descentM)} m{/if}
            </span>
          {/if}
          {#if row.chosen?.note}<span class="note">{row.chosen.note}</span>{/if}
        </li>
      {/each}
    </ul>
  </section>
{/if}

<style>
  .plan { margin: 0.75rem 0; }
  .pieces { margin: 0 0 0.4rem; font-size: var(--ks-text-sm); line-height: 1.4; color: var(--ks-page-muted); }
  .way-out { margin: 0.4rem 0 0; }
  header { display: flex; gap: 0.75rem; align-items: center; flex-wrap: wrap; }
  .total { font-weight: 600; font-variant-numeric: tabular-nums; }
  /* Reckoned, not published: lighter than the measured figures beside it. */
  .total.estimate { font-weight: 400; color: var(--ks-page-muted); cursor: help; }
  /* The page's own controls (as the hike log's), not the browser's stock ones. */
  button, select {
    min-height: 40px; box-sizing: border-box; font: inherit; font-size: var(--ks-text-md); color: inherit;
    border: 0; border-radius: 999px;
  }
  button { padding: 0 0.8rem; background: var(--ks-page-tonal); }
  button:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
  button:active { background: color-mix(in srgb, currentColor 14%, transparent); }
  select {
    border: 1px solid var(--ks-page-outline); border-radius: 12px;
    appearance: none; width: 100%; min-width: 0; padding: 0 2rem 0 0.6rem; text-overflow: ellipsis;
    background: transparent url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='m6 9 6 6 6-6' fill='none' stroke='%238a8378' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") no-repeat right 0.6rem center / 0.9rem;
  }
  @media (pointer: coarse) { button, select { min-height: 48px; } }
  ul { margin: 0.4rem 0 0; padding: 0; list-style: none; display: grid; gap: 0.35rem; }
  li {
    display: grid; grid-template-columns: 5rem minmax(0, 1fr) auto; gap: 0.4rem 0.6rem; align-items: center;
    padding: 0.25rem 0.6rem; border-left: 3px solid var(--ks-accent-fill);
  }
  .role { font-size: var(--ks-text-sm); opacity: 0.7;  }
  .name { font-weight: 600; }
  .figures { font-size: var(--ks-text-sm); opacity: 0.8; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .note { grid-column: 2 / -1; font-size: var(--ks-text-sm); line-height: 1.4; opacity: 0.75; }
  /* On a phone the figures take their own line, so the choice keeps its full name. */
  @media (max-width: 34rem) {
    li { grid-template-columns: 4.5rem minmax(0, 1fr); }
    .figures { grid-column: 2; }
  }
</style>
