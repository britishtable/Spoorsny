<script lang="ts">
  /**
   * The one shape of every card: a short summary, the key facts as chips, the rest folded under
   * headings, and the sources and checked date at the foot. `short` stops after the chips.
   * `quality` says a grade's stars rate quality, where there is room to.
   */
  import type { Card } from '$lib/map/info-card';
  import { checkedText } from '$lib/map/places';
  import GradeStars from './GradeStars.svelte';

  let { card, short = false, quality = false }: { card: Card; short?: boolean; quality?: boolean } = $props();

  // The summary stops at three lines; Read all lifts that when there is more. Another card is cut again.
  let summaryEl: HTMLParagraphElement | undefined = $state();
  let expanded = $state(false);
  let overflows = $state(false);
  $effect(() => {
    void card;
    expanded = false;
  });
  // Measured while cut, and again when the panel's width or the text's size changes it.
  $effect(() => {
    void card.summary;
    const el = summaryEl;
    if (!el || expanded) return;
    const measure = () => {
      overflows = el.scrollHeight > el.clientHeight + 1;
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  });
</script>

{#if card.summary}
  <p class="summary" class:clamped={!expanded} bind:this={summaryEl}>{card.summary}</p>
  {#if overflows || expanded}
    <button type="button" class="more" aria-expanded={expanded} onclick={() => (expanded = !expanded)}>Read all</button>
  {/if}
{/if}
{#if card.chips?.length}
  <ul class="chips">
    {#each card.chips as chip, i (i)}
      <li data-tone={chip.tone} title={chip.title}><span class="label">{chip.label}</span> <span class="value">{chip.value}{#if chip.stars}&nbsp;<GradeStars stars={chip.stars} {quality} />{/if}</span></li>
    {/each}
  </ul>
{/if}
{#if !short}
  <!-- Another card starts folded again, whatever was opened on the last. -->
  {#key card}
    {#each card.sections ?? [] as sec, i (i)}
      <details open={sec.open}>
        <summary>
          <h3 class="ks-group-title">{sec.heading}</h3>
          {#if sec.firstLine}<span class="first">{sec.firstLine}</span>{/if}
        </summary>
        {#each [sec.body, ...(sec.more ?? [])] as body, b (b)}
          {#if body.type === 'text'}
            {#each body.paragraphs as p, i (i)}<p class="text">{p}</p>{/each}
          {:else if body.type === 'list'}
            <ul class="text">
              {#each body.items as item, i (i)}<li>{item}</li>{/each}
            </ul>
          {:else}
            <table class="text">
              {#if body.head}
                <thead><tr><th>{body.head[0]}</th><th>{body.head[1]}</th></tr></thead>
              {/if}
              <tbody>
                {#each body.rows as row, i (i)}<tr><td>{row[0]}</td><td>{row[1]}</td></tr>{/each}
              </tbody>
            </table>
          {/if}
        {/each}
      </details>
    {/each}
  {/key}
  {#if card.sources?.length}
    <p class="src">From
      {#each card.sources as s, i (s.url)}
        <a href={s.url} target="_blank" rel="noopener" title={s.title}>{s.host}</a>{i < card.sources.length - 1 ? ', ' : ''}
      {/each}
    </p>
  {/if}
  {#if card.checked}<p class="checked">{checkedText(card.checked)}</p>{/if}
{/if}

<style>
  .summary { margin: 0.35rem 0 0; font-size: var(--ks-text-sm); line-height: 1.45; }
  /* Three lines of it: enough to know the place, short enough to leave the map in view. */
  .summary.clamped { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow: hidden; }
  .more {
    min-height: 44px; padding: 0; border: 0; background: none; color: var(--ks-page-muted);
    font: inherit; font-size: var(--ks-text-sm); text-decoration: underline; cursor: pointer;
  }
  /* The chips wrap onto as many rows as large text needs; a long value wraps inside its chip. */
  .chips { display: flex; flex-wrap: wrap; gap: 0.35rem; margin: 0.6rem 0 0; padding: 0; list-style: none; }
  .chips li {
    max-width: 100%; box-sizing: border-box; padding: 0.25rem 0.65rem; border-radius: var(--ks-radius-row);
    background: var(--ks-page-tonal); line-height: 1.35; overflow-wrap: break-word;
  }
  .label { font-size: var(--ks-text-xs); color: var(--ks-page-muted); }
  .value { font-size: var(--ks-text-sm); font-weight: 600; }
  .chips li[data-tone='muted'] .value { font-weight: 400; color: var(--ks-page-muted); }
  /* Clear, ringed: the warn ink stays over 4.5:1 on the page and the raised page, light and dark. */
  .chips li[data-tone='warn'] { background: transparent; border: 1px solid var(--ks-caveat); }
  .chips li[data-tone='warn'] span { color: var(--ks-caveat); }
  .text { margin: 0.35rem 0 0; font-size: var(--ks-text-sm); line-height: 1.45; }
  /* A fold: its heading, a chevron, and for a current warning its first line, open or shut. */
  details { margin-top: 0.4rem; border-top: 1px solid var(--ks-page-line); }
  summary { display: flex; flex-wrap: wrap; align-items: center; column-gap: 0.6rem; min-height: 44px; list-style: none; }
  summary::-webkit-details-marker { display: none; }
  summary::after {
    content: ''; order: 1; width: 0.45rem; height: 0.45rem; margin: 0 0.25rem 0 auto;
    border: solid var(--ks-page-muted); border-width: 0 2px 2px 0; transform: rotate(45deg);
  }
  details[open] > summary::after { transform: rotate(225deg); }
  /* A warning that is all its section holds has nothing to unfold. */
  summary:only-child::after { display: none; }
  summary .ks-group-title { margin: 0; padding: 0; font-size: var(--ks-text-sm); }
  .first { order: 2; flex-basis: 100%; padding-bottom: 0.35rem; font-size: var(--ks-text-sm); line-height: 1.4; color: var(--ks-caveat); }
  /* Shut, a warning says three lines of itself; opened, all of it. */
  details:not([open]) .first { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow: hidden; padding-bottom: 0; margin-bottom: 0.35rem; }
  details .text { margin-top: 0; }
  details .text + .text { margin-top: 0.35rem; }
  details ul { margin-bottom: 0; padding-left: 1.1rem; }
  details table { width: 100%; border-collapse: collapse; }
  th, td { padding: 0 0.6rem 0 0; text-align: left; vertical-align: top; }
  .src { margin: 0.55rem 0 0; font-size: var(--ks-text-xs); color: var(--ks-page-muted); }
  .src a { color: inherit; }
  .checked { margin: 0.2rem 0 0; font-size: var(--ks-text-xs); color: var(--ks-page-muted); }
</style>
