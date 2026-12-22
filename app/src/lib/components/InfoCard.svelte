<script lang="ts">
  /**
   * What a tap on the map opened, inside the panel (the phone's bottom sheet). It takes the panel's
   * place, with a way back to what was there; or, for a stretch of the route that is open, it sits
   * on top of that route's preview.
   */
  import { infoCard, closeCard } from '$lib/map/info-card';
  import { miniProfile } from '$lib/map/mini-profile';
  import { checkedText } from '$lib/map/places';
  import { base } from '$app/paths';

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
  // The phone's Back closes the card, back to what the panel held, as it closes the search.
  $effect(() => {
    const back = (e: Event) => {
      if ($infoCard) {
        e.preventDefault();
        closeCard();
      }
    };
    window.addEventListener('kaapspoor:back', back);
    return () => window.removeEventListener('kaapspoor:back', back);
  });
  $effect(() => {
    void $infoCard;
    draft = null;
  });
</script>

{#if $infoCard}
  {@const c = $infoCard}
  <div class="card" class:stretch={over !== null} role="dialog" aria-label={c.title}>
    <div class="head">
      <div class="titles">
        <h2>{over === c.title ? 'This stretch' : c.title}</h2>
        {#if c.sub}<p class="sub">{c.sub}</p>{/if}
      </div>
      <!-- The same close as a route's preview: a round cross at the right, over the phone's bar. -->
      {#if over === null}
        <button type="button" class="close" aria-label={back ? `Back to ${back}` : 'Back'} onclick={closeCard}>
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>
        </button>
      {/if}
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
      {#each c.sections ?? [] as sec (sec.heading)}
        <section class="sec">
          <h3 class="ks-group-title">{sec.heading}</h3>
          {#if sec.body.type === 'text'}
            {#each sec.body.paragraphs as p, i (i)}<p class="text">{p}</p>{/each}
          {:else if sec.body.type === 'list'}
            <ul class="text">
              {#each sec.body.items as item, i (i)}<li>{item}</li>{/each}
            </ul>
          {:else}
            <table class="text">
              {#if sec.body.head}
                <thead><tr><th>{sec.body.head[0]}</th><th>{sec.body.head[1]}</th></tr></thead>
              {/if}
              <tbody>
                {#each sec.body.rows as row, i (i)}<tr><td>{row[0]}</td><td>{row[1]}</td></tr>{/each}
              </tbody>
            </table>
          {/if}
        </section>
      {/each}
      {#if c.sources?.length}
        <p class="src">From
          {#each c.sources as s, i (s.url)}
            <a href={s.url} target="_blank" rel="noopener" title={s.title}>{s.host}</a>{i < c.sources.length - 1 ? ', ' : ''}
          {/each}
        </p>
      {/if}
      {#if c.checked}<p class="checked">{checkedText(c.checked)}</p>{/if}
      {#if c.link || c.routes?.length || c.actions?.length}
        <div class="acts">
          {#if c.link}<a class="go" href={c.link.href}>{c.link.label} <span aria-hidden="true">→</span></a>{/if}
          {#each c.routes ?? [] as r (r.id)}
            <a class="go" href="{base}/route/{r.id}">{r.title} <span aria-hidden="true">→</span></a>
          {/each}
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
  .close {
    flex: none; display: grid; place-items: center; width: 44px; height: 44px; margin-left: auto;
    border: none; border-radius: 50%; background: color-mix(in srgb, currentColor 8%, transparent);
    color: inherit; cursor: pointer;
  }
  .close:hover, .close:active { background: color-mix(in srgb, currentColor 16%, transparent); }
  @media (pointer: coarse) { .close { width: 44px; height: 44px; } }
  /* In the phone's sheet: over the bar's right end, where a route preview's close sits (the sheet
     is its positioned ancestor, so nothing between here and there may be positioned). */
  @media (max-width: 48rem) {
    :global(aside.sheet) .close { position: absolute; top: 8px; right: 0.75rem; z-index: 1; width: 44px; height: 44px; }
  }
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
  /* A place's Getting in, Rules, Safety: headed as the pages head a group, tighter for the card. */
  .sec .ks-group-title { margin: 0.9rem 0 0; padding: 0; font-size: 0.85rem; }
  .sec .text { margin-top: 0.15rem; }
  .sec ul { margin-bottom: 0; padding-left: 1.1rem; }
  .sec table { width: 100%; border-collapse: collapse; }
  .sec th, .sec td { padding: 0 0.6rem 0 0; text-align: left; vertical-align: top; }
  .checked { margin: 0.2rem 0 0; font-size: 0.78rem; color: var(--ks-page-muted); }
  .src { margin: 0.55rem 0 0; font-size: 0.78rem; color: var(--ks-page-muted); }
  .src a { color: inherit; }
  .edit { display: flex; flex-direction: column; gap: 0.5rem; margin-top: 0.5rem; align-items: flex-start; }
  .edit textarea {
    width: 100%; box-sizing: border-box; font: inherit; font-size: 0.9rem; padding: 0.5rem 0.6rem;
    border: 1px solid var(--ks-page-outline); border-radius: var(--ks-radius-row); background: transparent; color: inherit; resize: vertical;
  }
  .acts { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.75rem; }
  .act {
    min-height: 44px; padding: 0 0.95rem; border: 0; border-radius: 999px; font: inherit; font-size: var(--ks-text-sm);
    font-weight: 600; background: color-mix(in srgb, currentColor 8%, transparent); color: inherit; cursor: pointer;
  }
  .act.primary { background: var(--ks-accent-fill); color: #fff; }
  .act.danger { color: var(--ks-error); }
  .go {
    display: inline-flex; align-items: center; gap: 0.4rem; min-height: 44px;
    /* The accent a shade deeper: white on --ks-accent itself is 4:1, under AA for text this size. */
    padding: 0 0.9rem; border-radius: 999px; background: var(--ks-accent-fill, #2f5d4e); color: #fff;
    text-decoration: none; font-size: 0.85rem; font-weight: 600;
  }
</style>
