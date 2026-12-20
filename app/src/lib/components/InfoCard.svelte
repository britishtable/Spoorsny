<script lang="ts">
  /**
   * What a tap on the map opened, inside the panel (the phone's bottom sheet). It takes the panel's
   * place, with a way back to what was there; or, for a stretch of the route that is open, it sits
   * on top of that route's preview.
   */
  import { infoCard, closeCard } from '$lib/map/info-card';
  import { miniProfile } from '$lib/map/mini-profile';

  let {
    back = null,
    over = null
  }: {
    /** What the panel held before, named on the way back to it. */
    back?: string | null;
    /** The open route this card is a stretch of: its title, which is then not said twice. */
    over?: string | null;
  } = $props();

  // The note being typed, until saved; a new card starts from its own value.
  let draft = $state<string | null>(null);
  $effect(() => {
    void $infoCard;
    draft = null;
  });
</script>

{#if $infoCard}
  {@const c = $infoCard}
  <div class="card" class:stretch={over !== null} role="dialog" aria-label={c.title}>
    {#if over === null}
      <button type="button" class="back" aria-label={back ? `Back to ${back}` : 'Back'} onclick={closeCard}>
        <span aria-hidden="true">←</span> <span class="where">{back ?? 'Back'}</span>
      </button>
    {/if}
    <div class="head">
      <div class="titles">
        <h2>{over === c.title ? 'This stretch' : c.title}</h2>
        {#if c.sub}<p class="sub">{c.sub}</p>{/if}
      </div>
    </div>
    <div class="body">
      {#if c.profile && c.profile.points.length > 1}
        {@const mp = miniProfile(c.profile.points, 300, 56, c.profile.markerM)}
        <svg class="prof" viewBox="0 0 300 56" preserveAspectRatio="none" role="img"
          aria-label="Height profile: {mp.bottom.toLocaleString('en-US')} to {mp.top.toLocaleString('en-US')} m">
          <path d={mp.area} fill="#f28c28" opacity="0.22" />
          <path d={mp.line} fill="none" stroke="#c2410c" stroke-width="1.6" vector-effect="non-scaling-stroke" />
          {#if mp.marker}<circle cx={mp.marker.x} cy={mp.marker.y} r="4" fill="#1d4ed8" stroke="#fff" stroke-width="1.5" />{/if}
        </svg>
        <p class="range">{mp.bottom.toLocaleString('en-US')}–{mp.top.toLocaleString('en-US')} m</p>
      {/if}
      {#if c.text}<p class="text">{c.text}</p>{/if}
      {#if c.edit}
        {@const ed = c.edit}
        <form class="edit" onsubmit={(e) => { e.preventDefault(); ed.save(draft ?? ed.value); }}>
          <textarea aria-label="Note" rows="2" placeholder={ed.placeholder} value={ed.value}
            oninput={(e) => (draft = (e.currentTarget as HTMLTextAreaElement).value)}></textarea>
          <button type="submit" class="act primary">Save note</button>
        </form>
      {/if}
      {#each c.lines ?? [] as l, i (i)}
        <p class="line {l.tone ?? ''}">{l.text}</p>
      {/each}
      {#if c.sources?.length}
        <p class="src">From
          {#each c.sources as s, i (s.url)}
            <a href={s.url} target="_blank" rel="noopener" title={s.title}>{s.host}</a>{i < c.sources.length - 1 ? ', ' : ''}
          {/each}
        </p>
      {/if}
      {#if c.link || c.actions?.length}
        <div class="acts">
          {#if c.link}<a class="go" href={c.link.href}>{c.link.label} <span aria-hidden="true">→</span></a>{/if}
          {#each c.actions ?? [] as a (a.label)}
            <button type="button" class="act {a.tone ?? ''}" onclick={a.run}>{a.label}</button>
          {/each}
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  /* Part of the panel, so it wears the panel's paper and ink in either scheme, and the panel scrolls it. */
  .card { display: flex; flex-direction: column; padding: 0 var(--ks-inset, 0.5rem) 0.5rem; }
  .card.stretch { margin-bottom: 1rem; padding: 0.6rem 0.8rem 0.8rem; border-radius: var(--ks-radius-pop); background: var(--ks-page-raised); }
  .back {
    display: inline-flex; align-items: center; gap: 0.4rem; align-self: flex-start; max-width: 100%;
    min-height: 48px; margin: 0 0 0.25rem calc(-1 * var(--ks-inset, 0.5rem)); padding: 0 var(--ks-inset, 0.5rem);
    border: 0; border-radius: 8px; background: transparent; color: inherit; font: inherit; cursor: pointer;
  }
  .where { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .back:hover, .back:focus-visible { background: color-mix(in srgb, currentColor 8%, transparent); }
  .back:active { background: color-mix(in srgb, currentColor 14%, transparent); }
  .head { display: flex; align-items: flex-start; gap: 0.5rem; }
  .titles { flex: 1; min-width: 0; }
  h2 { margin: 0; font-size: 1.2rem; font-weight: 650; line-height: 1.25; }
  .stretch h2 { font-size: 1rem; }
  .sub { margin: 0.1rem 0 0; font-size: 0.85rem; color: var(--ks-page-muted); }
  /* In the phone's sheet the bar above is the title: the heading stays for a screen reader, unseen. */
  @media (max-width: 48rem) {
    :global(aside.sheet) .card:not(.stretch) h2 { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  }
  .act:not(.primary):hover, .act:not(.primary):active { background: color-mix(in srgb, currentColor 16%, transparent); }
  .body { padding: 0.2rem 0 0.4rem; }
  .prof { display: block; width: 100%; height: 56px; margin-top: 0.4rem; }
  .range { margin: 0.1rem 0 0; font-size: 0.72rem; color: var(--ks-page-muted); text-align: right; }
  .text { margin: 0.35rem 0 0; font-size: 0.9rem; line-height: 1.45; }
  .line { margin: 0.4rem 0 0; font-size: 0.84rem; line-height: 1.4; }
  .line.water { color: var(--ks-water); }
  .line.muted { color: var(--ks-page-muted); }
  .line.warn { color: var(--ks-caveat); }
  .src { margin: 0.55rem 0 0; font-size: 0.78rem; color: var(--ks-page-muted); }
  .src a { color: inherit; }
  .edit { display: flex; flex-direction: column; gap: 0.5rem; margin-top: 0.5rem; align-items: flex-start; }
  .edit textarea {
    width: 100%; box-sizing: border-box; font: inherit; font-size: 0.9rem; padding: 0.5rem 0.6rem;
    border: 1px solid var(--ks-page-outline); border-radius: var(--ks-radius-row); background: transparent; color: inherit; resize: vertical;
  }
  .acts { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.75rem; }
  .act {
    min-height: 40px; padding: 0 0.95rem; border: 0; border-radius: 999px; font: inherit; font-size: 0.85rem;
    font-weight: 600; background: color-mix(in srgb, currentColor 8%, transparent); color: inherit; cursor: pointer;
  }
  .act.primary { background: var(--ks-page-ink); color: var(--ks-page); }
  .act.danger { color: var(--ks-error); }
  .go {
    display: inline-flex; align-items: center; gap: 0.4rem; min-height: 40px;
    /* The accent a shade deeper: white on --ks-accent itself is 4:1, under AA for text this size. */
    padding: 0 0.9rem; border-radius: 999px; background: var(--ks-accent-fill, #2f5d4e); color: #fff;
    text-decoration: none; font-size: 0.85rem; font-weight: 600;
  }
</style>
