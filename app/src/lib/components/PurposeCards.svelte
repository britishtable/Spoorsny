<script lang="ts">
  /**
   * The three things people come for, at the top of the panel and in sight even while the phone's
   * sheet is folded. One with nothing in the region, and no overview of it either, says so and
   * cannot be chosen: it would open an empty page. The pill (PurposeControl) still points to the
   * region that has some.
   */
  import { PURPOSES, type PurposeId } from '../data/purposes';
  import { purposeOpen } from './purpose-cards';

  let { counts, overviews = {}, regionName, onchoose }: {
    /** Matches in the open region; a purpose missing here is still loading. */
    counts: Partial<Record<PurposeId, number>>;
    /** The purposes the open region has an overview of. */
    overviews?: Partial<Record<PurposeId, boolean>>;
    regionName: string;
    onchoose: (id: PurposeId) => void;
  } = $props();

  const SHORT: Record<PurposeId, string> = { 'multi-day': 'Multi-day', scrambles: 'Scrambles', explore: 'Explore' };
  const UNIT: Record<PurposeId, [string, string]> = { 'multi-day': ['hike', 'hikes'], scrambles: ['route', 'routes'], explore: ['place', 'places'] };
  const ICON: Record<PurposeId, string> = {
    'multi-day': 'M12 4 3 20h18L12 4Zm0 8-4.5 8M12 12l4.5 8',
    scrambles: 'M2 20 9 6l4 7 3-4 6 11H2Z',
    explore: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm3.8 5.2-2.2 5.4-5.4 2.2 2.2-5.4 5.4-2.2Z'
  };
  const line = (id: PurposeId) => {
    const n = counts[id];
    return n === undefined ? '' : n === 0 ? `None in ${regionName} yet` : `${n} ${UNIT[id][n === 1 ? 0 : 1]}`;
  };
  const closed = (id: PurposeId) => purposeOpen(counts[id], !!overviews[id]) === false;
</script>

<div class="cards" role="group" aria-label="What are you here for?">
  {#each PURPOSES as p (p.id)}
    <!-- aria-disabled, not disabled: the card stays in the tab order, so its "None in" is read out. -->
    <button type="button" class:none={counts[p.id] === 0} aria-disabled={closed(p.id) ? 'true' : undefined}
      aria-label={`${p.label}${line(p.id) ? `, ${line(p.id)}` : ''}`} onclick={() => { if (!closed(p.id)) onchoose(p.id); }}>
      <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d={ICON[p.id]} fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" /></svg>
      <span class="label">{SHORT[p.id]}</span>
      <span class="n">{line(p.id) || ' '}</span>
    </button>
  {/each}
</div>

<style>
  /* Three across while a word such as "Scrambles" fits a third of the phone; with a large phone font
     and Larger text it doesn't, and the cards go two across rather than cut the word. */
  .cards {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, calc(var(--ks-text-md) * 5.2)), 1fr));
    gap: 0.5rem; padding: 0.25rem 0 0.6rem;
  }
  button {
    display: flex; flex-direction: column; align-items: flex-start; min-height: 84px; padding: 0.6rem 0.7rem;
    border: 0; border-radius: var(--ks-radius-pop); background: var(--ks-accent-fill); color: #fff;
    font: inherit; line-height: 1.25; text-align: left; cursor: pointer;
  }
  button:hover, button:active { background: var(--ks-accent-fill-strong); }
  .label { margin-top: 0.35rem; font-size: var(--ks-text-md); font-weight: 700; }
  /* Wraps rather than runs out of the card at a larger text size. */
  .n { font-size: var(--ks-text-sm); }
  /* Nothing here: quieter. With an overview it is still a way in; without, it is not a button to press. */
  .none { background: var(--ks-page-raised); color: inherit; }
  .none:hover, .none:active { background: color-mix(in srgb, currentColor 14%, var(--ks-page)); }
  .none[aria-disabled='true'] { cursor: default; color: var(--ks-muted); }
  .none[aria-disabled='true']:hover, .none[aria-disabled='true']:active { background: var(--ks-page-raised); }
</style>
