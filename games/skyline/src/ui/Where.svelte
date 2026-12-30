<script lang="ts">
  import type { View } from '../content/types';
  import { drawMap, mapPlace } from '../lib/draw';

  /** The small map: where you stand, which way you look, and the peaks in question. */
  let { view, places, named, answer = null }: { view: View; places: number[]; named: boolean; answer?: number | null } = $props();
  let size = $state(0), canvas = $state<HTMLCanvasElement>();
  $effect(() => { if (canvas && size) drawMap(canvas, view, size); });
  const at = $derived(mapPlace(view.map, size));
  const me = $derived({ x: at.x(view.from.lon), y: at.y(view.from.lat) });
  const wedge = $derived.by(() => {
    const far = size * 1.5, p = (b: number) => `${me.x + Math.sin((b * Math.PI) / 180) * far} ${me.y - Math.cos((b * Math.PI) / 180) * far}`;
    return `M${me.x} ${me.y}L${p(view.bearing - view.fov / 2)}L${p(view.bearing)}L${p(view.bearing + view.fov / 2)}Z`;
  });
  // Names sit beside their triangles, on whichever side has room and no other name.
  const marks = $derived.by(() => {
    const used: { x: number; y: number; w: number }[] = [{ x: me.x - 7, y: me.y, w: 14 }];
    const pts = places.map((i) => ({ i, name: view.peaks[i].name.replace(/\s*\(.*\)/, ''), x: at.x(view.peaks[i].lon), y: at.y(view.peaks[i].lat) }));
    for (const p of pts) used.push({ x: p.x - 7, y: p.y - 2, w: 14 });
    return pts.map((p) => {
      const w = p.name.length * 6.1 + 4;
      const spots = [[p.x + 9, p.y + 4], [p.x - 9 - w, p.y + 4], [p.x - w / 2, p.y + 19], [p.x - w / 2, p.y - 10], [p.x + 5, p.y + 17], [p.x + 5, p.y - 9], [p.x - w - 5, p.y + 17], [p.x - w - 5, p.y - 9], [p.x - w / 2, p.y + 32], [p.x - w / 2, p.y - 23]].map(([x, y]) => [Math.min(Math.max(3, x), size - w - 3), y]);
      const cost = ([x, y]: number[]) => Math.max(0, 12 - y) * 9 + Math.max(0, y - size + 4) * 9
        + used.filter((u) => Math.abs(u.y - (y - 4)) < 13 && x < u.x + u.w + 2 && x + w + 2 > u.x).length * 60 + (Math.abs(y - p.y) > 20 ? 25 : 0);
      const [x, y] = spots.reduce((a, b) => (cost(b) < cost(a) ? b : a));
      used.push({ x, y: y - 4, w });
      return { ...p, tx: x, ty: y };
    });
  });
  // North stands in whichever upper corner is emptier.
  const north = $derived.by(() => {
    const near = (x: number) => Math.min(...[me, ...marks].map((m) => Math.hypot(m.x - x, m.y - 18)), ...(named ? marks.map((m) => (Math.abs(m.ty - 14) < 22 && x > m.tx - 12 && x < m.tx + m.name.length * 6.1 + 12 ? 0 : 99)) : []));
    return near(size - 15) >= Math.min(30, near(15)) ? size - 15 : 15;
  });
</script>

<div class="map" bind:clientWidth={size}>
  <canvas bind:this={canvas} style:width="{size}px" style:height="{size}px"></canvas>
  <svg width={size} height={size} role="img" aria-label="Map: you stand at {view.from.name}">
    <path d={wedge} class="wedge" />
    <circle cx={me.x} cy={me.y} r="5.5" class="me" />
    {#each marks as m}
      <path d="M{m.x} {m.y - 7}l6.5 11h-13z" class={['tri', m.i === answer && 'ans']} />
      {#if named}<text x={m.tx} y={m.ty} class={{ ans: m.i === answer }}>{m.name}</text>{/if}
    {/each}
    <g transform="translate({north} 18)"><path d="M0-10l4.5 9h-9z" class="north" /><text y="11" x="-4.4" class="n">N</text></g>
  </svg>
</div>

<style>
  .map { position: relative; width: 100%; aspect-ratio: 1; background: #f8f7f1; border-radius: 10px; overflow: hidden; border: 1px solid var(--line); }
  canvas, svg { position: absolute; inset: 0; display: block; }
  .wedge { fill: rgb(242 194 48 / 0.26); stroke: rgb(27 36 32 / 0.55); stroke-width: 1; }
  .me { fill: var(--green); stroke: #fff; stroke-width: 2; }
  .tri { fill: #fff; stroke: var(--ink); stroke-width: 1.5; stroke-linejoin: round; }
  .tri.ans { fill: var(--mark); stroke-width: 2; }
  text { font: 600 11.5px system-ui, sans-serif; fill: var(--ink); paint-order: stroke; stroke: #f8f7f1; stroke-width: 3px; stroke-linejoin: round; }
  text.ans { font-weight: 800; }
  .north { fill: var(--muted); } .n { font-size: 10.5px; fill: var(--muted); }
</style>
