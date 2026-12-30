<script lang="ts">
  import type { View } from '../content/types';
  import { SHEET_H, SHEET_W } from '../content/types';
  import { drawView, placeLabels, type Label } from '../lib/draw';
  import { metres } from '../engine/rules';

  /**
   * The drawing. `mode` says what stands on it: nothing, a pointer over the asked summit,
   * letters to pick from, or every name.
   */
  let { view, mode, picked = null, onpick }: { view: View; mode: 'bare' | 'mark' | 'letters' | 'names'; picked?: number | null; onpick?: (peak: number) => void } = $props();
  let width = $state(0), canvas = $state<HTMLCanvasElement>();
  const s = $derived(width / SHEET_W), height = $derived(Math.round(width * (SHEET_H / SHEET_W)));
  $effect(() => { if (canvas && width) drawView(canvas, view, width); });

  let pen: CanvasRenderingContext2D | null = null;
  const measure = (bold: boolean) => (t: string) => {
    pen ??= document.createElement('canvas').getContext('2d')!;
    pen.font = `${bold ? 700 : 500} 12.5px system-ui, sans-serif`;
    return pen.measureText(t).width + 2;
  };
  const short = (n: string) => (n.length > 24 ? n.replace(/\s*\(.*\)/, '') : n);
  const labels = $derived<Label[]>(mode === 'names' && width ? placeLabels(view, width, measure(true), (i) => `${short(view.peaks[i].name)} ${metres(view.peaks[i].ele)}`) : []);
  const a = $derived(view.peaks[view.answer]);
  const spots = $derived((view.find ?? []).map((i, k) => ({ i, letter: 'ABCD'[k], x: view.peaks[i].at![0] * s, y: view.peaks[i].at![1] * s })));

  // A tap anywhere picks the nearest lettered summit, so nobody has to hit a small ring.
  function tap(e: MouseEvent) {
    if (mode !== 'letters' || !onpick) return;
    const x = e.clientX - (e.currentTarget as HTMLElement).getBoundingClientRect().left;
    onpick(spots.reduce((p, q) => (Math.abs(q.x - x) < Math.abs(p.x - x) ? q : p)).i);
  }
</script>

<!-- The letters have buttons of their own below the drawing, so a keyboard needs nothing here. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class={['sheet', mode === 'letters' && 'tap']} bind:clientWidth={width} style:height="{height}px" onclick={tap}>
  <canvas bind:this={canvas} style:width="{width}px" style:height="{height}px" aria-label="Pen drawing of the skyline from {view.from.name}"></canvas>
  {#if width}
    <svg {width} {height} aria-hidden="true">
      {#if mode === 'mark' && a.at}
        <g class="drop" transform="translate({a.at[0] * s} {a.at[1] * s})">
          <path d="M0-9V-26" class="lead" /><circle r="4.2" class="ring" /><path d="M0-22l-11-19h22z" class="flag" />
        </g>
      {:else if mode === 'letters'}
        {#each spots as p}
          <g transform="translate({p.x} {p.y})"><path d="M0-6V-24" class="lead" /><circle r="3.6" class="ring" />
            <circle cy="-37" r="14.5" class={['disc', picked === p.i && 'on']} /><text y="-32" class="letter">{p.letter}</text></g>
        {/each}
      {:else if mode === 'names'}
        {#each labels as l}
          <path d="M{l.px} {l.y + 4}V{l.py - 6}" class={['lead', l.i === view.answer && 'strong']} />
          <circle cx={l.px} cy={l.py} r={l.i === view.answer ? 4.4 : 2.6} class={['ring', l.i === view.answer && 'ans']} />
          {#if l.i === view.answer}<rect x={l.x - 5} y={l.y - 13} width={l.w + 10} height="18" rx="4" class="plate" />{/if}
          <text x={l.x} y={l.y} class={['name', l.i === view.answer && 'strong']}>{l.text}</text>
        {/each}
      {/if}
    </svg>
  {/if}
</div>

<style>
  .sheet { position: relative; width: 100%; background: var(--sheet); overflow: hidden; }
  .tap { cursor: pointer; }
  canvas, svg { position: absolute; inset: 0; display: block; }
  .lead { stroke: var(--ink); stroke-width: 1; stroke-dasharray: 2 2.5; fill: none; opacity: 0.75; }
  .lead.strong { stroke-dasharray: none; opacity: 1; }
  .ring { fill: var(--sheet); stroke: var(--ink); stroke-width: 1.5; }
  .ring.ans { fill: var(--mark); }
  .flag, .disc { fill: var(--mark); stroke: var(--ink); stroke-width: 1.8; stroke-linejoin: round; }
  .disc.on { stroke-width: 3.6; }
  .letter { font: 700 15px system-ui, sans-serif; text-anchor: middle; fill: var(--ink); }
  .name { font: 500 12.5px system-ui, sans-serif; fill: var(--ink); paint-order: stroke; stroke: var(--sheet); stroke-width: 3px; stroke-linejoin: round; }
  .name.strong { font-weight: 700; stroke: none; }
  .plate { fill: var(--mark); }
  .drop .flag { animation: drop 0.45s cubic-bezier(0.3, 1.4, 0.6, 1); }
  @keyframes drop { from { transform: translateY(-26px); opacity: 0; } }
</style>
