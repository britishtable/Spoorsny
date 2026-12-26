<script lang="ts">
  /**
   * The things people come for, at the top of the panel and in sight even while the phone's
   * sheet is folded. One with nothing in the region, and no overview of it either, is not shown: it
   * would open an empty page (the owner chose hiding over a greyed-out card, 2026-12-23). The pill
   * (PurposeControl) still points to the region that has some.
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

  const SHORT: Record<PurposeId, string> = { 'day-hikes': 'Day hikes', 'multi-day': 'Multi-day', scrambles: 'Scrambles', explore: 'Explore' };
  const UNIT: Record<PurposeId, [string, string]> = { 'day-hikes': ['route', 'routes'], 'multi-day': ['hike', 'hikes'], scrambles: ['route', 'routes'], explore: ['place', 'places'] };
  const ICON: Record<PurposeId, string> = {
    // The sun over the horizon: a day out.
    'day-hikes': 'M3 18h18M7.5 18a4.5 4.5 0 0 1 9 0M12 7v2.5M4.5 10.5l1.8 1.8M19.5 10.5l-1.8 1.8',
    'multi-day': 'M12 4 3 20h18L12 4Zm0 8-4.5 8M12 12l4.5 8',
    scrambles: 'M2 20 9 6l4 7 3-4 6 11H2Z',
    explore: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm3.8 5.2-2.2 5.4-5.4 2.2 2.2-5.4 5.4-2.2Z'
  };
  const line = (id: PurposeId) => {
    const n = counts[id];
    return n === undefined ? '' : n === 0 ? `None in ${regionName} yet` : `${n} ${UNIT[id][n === 1 ? 0 : 1]}`;
  };
  const closed = (id: PurposeId) => purposeOpen(counts[id], !!overviews[id]) === false;
  let shown = $derived(PURPOSES.filter((p) => !closed(p.id)));
</script>

<div class="cards" class:four={shown.length === 4} role="group" aria-label="What are you here for?">
  {#each shown as p (p.id)}
    <button type="button" class:none={counts[p.id] === 0}
      aria-label={`${p.label}${line(p.id) ? `, ${line(p.id)}` : ''}`} onclick={() => onchoose(p.id)}>
      <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d={ICON[p.id]} fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" /></svg>
      <span class="words">
        <span class="label">{SHORT[p.id]}</span>
        <span class="n">{line(p.id) || ' '}</span>
      </span>
    </button>
  {/each}
</div>

<style>
  /* Three across while a word such as "Scrambles" fits a third of the phone; with a large phone font
     and Larger text it doesn't, and the cards go two across rather than cut the word. */
  .cards {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, calc(var(--ks-text-md) * 5.2)), 1fr));
    gap: 0.5rem; padding: 0.25rem 0 0.6rem;
    /* Its em is a label's size, and the widths below are in it: they follow the text size too. */
    container-type: inline-size; font-size: var(--ks-text-md);
  }
  button {
    display: flex; flex-direction: column; align-items: flex-start; min-height: 84px; padding: 0.6rem 0.7rem;
    border: 0; border-radius: var(--ks-radius-pop); background: var(--ks-accent-fill); color: #fff;
    font: inherit; line-height: 1.25; text-align: left; cursor: pointer;
  }
  button:hover, button:active { background: var(--ks-accent-fill-strong); }
  .words { display: flex; flex-direction: column; margin-top: 0.35rem; min-width: 0; }
  .label { font-size: var(--ks-text-md); font-weight: 700; }
  /* Wraps rather than runs out of the card at a larger text size. */
  .n { font-size: var(--ks-text-sm); }
  /* All four: a fourth does not fit the row on a phone ("Scrambles" was cut) and sat alone under
     three beside the map, so they go two by two, each with its icon beside its words to keep the
     folded sheet low. */
  .four { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .four button { flex-direction: row; align-items: center; gap: 0.6rem; min-height: 56px; padding-block: 0.45rem; }
  .four svg { flex: none; }
  .four .words { margin-top: 0; }
  /* Few letters to the row, on a small phone or with large text: more of the card for its words, and
     then the icon above them, or "Scrambles" runs out of its card. */
  @container (max-width: 19em) { button { padding-inline: 0.45rem; } }
  @container (max-width: 15em) {
    .four button { flex-direction: column; align-items: flex-start; justify-content: center; gap: 0.2rem; }
  }
  /* Nothing listed, but an overview: quieter, and still a way in. */
  .none { background: var(--ks-page-raised); color: inherit; }
  .none:hover, .none:active { background: color-mix(in srgb, currentColor 14%, var(--ks-page)); }
</style>
