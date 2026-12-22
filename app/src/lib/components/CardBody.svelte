<script lang="ts">
  /**
   * The one shape of every card: a short summary, the key facts as chips, the rest folded under
   * headings, and the sources and checked date at the foot. `short` stops after the chips.
   */
  import type { Card } from '$lib/map/info-card';
  import { checkedText } from '$lib/map/places';

  let { card, short = false }: { card: Card; short?: boolean } = $props();
</script>

{#if card.summary}<p class="summary">{card.summary}</p>{/if}
{#if card.chips?.length}
  <ul class="chips">
    {#each card.chips as chip, i (i)}
      <li data-tone={chip.tone}><span class="label">{chip.label}</span> <span class="value">{chip.value}</span></li>
    {/each}
  </ul>
{/if}
{#if !short}
  <!-- Plain words, for a card not yet moved to the shape. -->
  {#if card.text}<p class="text">{card.text}</p>{/if}
  {#each card.lines ?? [] as l, i (i)}
    <p class="line {l.tone ?? ''}">{l.text}</p>
  {/each}
  <!-- Another card starts folded again, whatever was opened on the last. -->
  {#key card}
    {#each card.sections ?? [] as sec (sec.heading)}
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
  /* The chips wrap onto as many rows as large text needs; a long value wraps inside its chip. */
  .chips { display: flex; flex-wrap: wrap; gap: 0.35rem; margin: 0.6rem 0 0; padding: 0; list-style: none; }
  .chips li {
    max-width: 100%; box-sizing: border-box; padding: 0.25rem 0.65rem; border-radius: var(--ks-radius-row);
    background: var(--ks-page-tonal); line-height: 1.35; overflow-wrap: break-word;
  }
  .label { font-size: var(--ks-text-xs); color: var(--ks-page-muted); }
  .value { font-size: var(--ks-text-sm); font-weight: 600; }
  .chips li[data-tone='muted'] .value { font-weight: 400; color: var(--ks-page-muted); }
  .chips li[data-tone='warn'] { background: color-mix(in srgb, var(--ks-caveat) 14%, transparent); }
  .chips li[data-tone='warn'] span { color: var(--ks-caveat); }
  .text { margin: 0.35rem 0 0; font-size: var(--ks-text-sm); line-height: 1.45; }
  .line { margin: 0.4rem 0 0; font-size: var(--ks-text-sm); line-height: 1.4; }
  .line.water { color: var(--ks-water); }
  .line.muted { color: var(--ks-page-muted); }
  .line.warn { color: var(--ks-caveat); }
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
  details .text { margin-top: 0; }
  details .text + .text { margin-top: 0.35rem; }
  details ul { margin-bottom: 0; padding-left: 1.1rem; }
  details table { width: 100%; border-collapse: collapse; }
  th, td { padding: 0 0.6rem 0 0; text-align: left; vertical-align: top; }
  .src { margin: 0.55rem 0 0; font-size: var(--ks-text-xs); color: var(--ks-page-muted); }
  .src a { color: inherit; }
  .checked { margin: 0.2rem 0 0; font-size: var(--ks-text-xs); color: var(--ks-page-muted); }
</style>
