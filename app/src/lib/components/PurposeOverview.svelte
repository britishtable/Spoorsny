<script lang="ts">
  /** A purpose's overview for the region, above its list: what it is like, where to start, how to do it. */
  import type { Overview, OverviewPick } from '../data/overviews';

  let { overview, titleOf, onpick }: {
    overview: Overview;
    /** A route's title, from its id. */
    titleOf: (routeId: string) => string;
    onpick: (pick: OverviewPick) => void;
  } = $props();
</script>

<section class="overview" aria-label="Overview">
  <p class="intro">{overview.intro}</p>
  {#each overview.find as f (f.title)}
    <h2>{f.title}</h2>
    <p>{f.text}</p>
  {/each}

  {#if overview.picks.length}
    <h2>Start with</h2>
    <ul class="picks">
      {#each overview.picks as p (p.route ?? p.place)}
        <li>
          <button type="button" onclick={() => onpick(p)}>
            <span class="name">{p.route ? titleOf(p.route) : p.place}</span>
            <span class="why">{p.why}</span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}

  {#if overview.how.length}
    <h2>How to do it</h2>
    {#each overview.how as h (h.title)}
      <details>
        <summary>{h.title}</summary>
        <p>{h.text}</p>
      </details>
    {/each}
  {/if}

  <details class="src">
    <summary>Where this comes from</summary>
    <ul>
      {#each overview.sources as s (s.url)}<li><a href={s.url} target="_blank" rel="noopener">{s.title}</a></li>{/each}
    </ul>
  </details>
</section>
<h2 class="all">All of them</h2>

<style>
  .overview { padding: 0.25rem var(--ks-inset, 0.5rem) 0.5rem; }
  p { margin: 0; line-height: 1.5; font-size: 0.95rem; }
  .intro { font-size: 1.05rem; }
  h2 { margin: 1.1rem 0 0.25rem; font-size: 1rem; font-weight: 700; line-height: 1.3; }
  .all { margin: 1.25rem 0 0.5rem; padding-inline: var(--ks-inset, 0.5rem); }
  /* Beside the map the list has this heading itself; in the phone's sheet the bar says it. */
  @media (min-width: 48.01rem) { .all { display: none; } }
  ul { margin: 0; padding: 0; list-style: none; }
  .picks { display: flex; flex-direction: column; gap: 0.5rem; margin-top: 0.4rem; }
  .picks button {
    display: flex; flex-direction: column; gap: 0.15rem; width: 100%; box-sizing: border-box; min-height: 48px;
    padding: 0.65rem 0.8rem; border: 0; border-radius: var(--ks-radius-row); background: var(--ks-page-raised);
    color: inherit; font: inherit; text-align: left; line-height: 1.35; cursor: pointer;
  }
  .picks button:hover, .picks button:active { background: color-mix(in srgb, currentColor 14%, var(--ks-page)); }
  .name { font-weight: 650; }
  .why { font-size: 0.88rem; color: var(--ks-page-muted); }
  details { border-top: 1px solid var(--ks-page-line); }
  summary { min-height: 48px; display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; cursor: pointer; font-weight: 600; font-size: 0.95rem; list-style: none; }
  summary::-webkit-details-marker { display: none; }
  summary::after { content: '+'; flex: none; font-size: 1.25rem; font-weight: 400; color: var(--ks-page-muted); }
  details[open] > summary::after { content: '–'; }
  details > p { padding-bottom: 0.8rem; }
  .src { border-bottom: 1px solid var(--ks-page-line); }
  .src summary { font-weight: 400; font-size: 0.85rem; color: var(--ks-page-muted); }
  .src li { padding: 0.3rem 0; font-size: 0.85rem; }
  .src ul { padding-bottom: 0.6rem; }
  .src a { color: inherit; }
</style>
