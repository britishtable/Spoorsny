<script lang="ts">
  import { at, heightRange, lengthOf, type P } from '../engine/rules';
  import { km, metres } from '../lib/words';

  /** A walk from the side: height against distance. Slide along it to move the walker, `along` metres in. */
  let { path, along = null, onslide }: { path: P[]; along?: number | null; onslide: (m: number) => void } = $props();
  const W = 360, H = 100, TOP = 8, BOTTOM = 6;
  const total = $derived(lengthOf(path));
  const shape = $derived.by(() => {
    const [lo, hi] = heightRange(path), span = Math.max(80, hi - lo);
    const Y = (z: number) => H - BOTTOM - ((z - lo) / span) * (H - TOP - BOTTOM);
    const d = path.map((p) => `L${((p[2] / total) * W).toFixed(1)} ${Y(p[3]).toFixed(1)}`).join('');
    // Two or three round heights to read the ground against.
    const step = [50, 100, 200, 250, 500, 1000].find((s) => span / s <= 3.4) ?? 1000;
    const marks: { z: number; y: number }[] = [];
    for (let z = Math.ceil((lo + span * 0.06) / step) * step; z <= lo + span * 0.97; z += step) marks.push({ z, y: Y(z) });
    return { lo, hi, Y, line: `M${d.slice(1)}`, area: `M0 ${H}${d}L${W} ${H}Z`, marks };
  });
  const here = $derived(along === null ? null : at(path, along));

  function slide(ev: PointerEvent) {
    if (ev.type === 'pointermove' && ev.pointerType === 'mouse' && !ev.buttons) return;
    const box = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    if (ev.type === 'pointerdown') (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    onslide(Math.max(0, Math.min(1, (ev.clientX - box.left) / box.width)) * total);
  }
  function key(ev: KeyboardEvent) {
    const step = { ArrowRight: total / 40, ArrowUp: total / 40, ArrowLeft: -total / 40, ArrowDown: -total / 40, Home: -total, End: total }[ev.key];
    if (!step) return;
    ev.preventDefault();
    onslide(Math.max(0, Math.min(total, (along ?? 0) + step)));
  }
</script>

<div class="profile">
  <div class="plot" role="slider" tabindex="0" onpointerdown={slide} onpointermove={slide} onkeydown={key}
    aria-label="The profile: starts at {metres(path[0][3])}, highest {metres(shape.hi)}, lowest {metres(shape.lo)}, ends at {metres(path[path.length - 1][3])} after {km(total)}. Slide to walk along it."
    aria-valuemin="0" aria-valuemax={Math.round(total)} aria-valuenow={Math.round(along ?? 0)} aria-valuetext={here ? `${km(along!)} along, ${metres(here[3])} high` : 'Not walking yet'}>
    <svg viewBox="0 0 {W} {H}" preserveAspectRatio="none" aria-hidden="true">
      <path d={shape.area} fill="color-mix(in srgb, var(--green) 20%, var(--paper))" />
      {#each shape.marks as m}<path d="M0 {m.y}H{W}" stroke="var(--ink)" stroke-opacity="0.16" vector-effect="non-scaling-stroke" />{/each}
      <path d={shape.line} fill="none" stroke="var(--green)" stroke-width="2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
    </svg>
    {#each shape.marks as m}<span class="mark" style:top="{m.y}%">{m.z} m</span>{/each}
    {#if here}
      <i class="rule" style:left="{(along! / total) * 100}%"></i>
      <i class="dot" style:left="{(along! / total) * 100}%" style:top="{shape.Y(here[3])}%"></i>
    {/if}
  </div>
  <p class="axis"><span>Start {metres(path[0][3])}</span><span>{km(total)} long</span><span>End {metres(path[path.length - 1][3])}</span></p>
</div>

<style>
  .plot { position: relative; height: 108px; border-radius: 8px; background: var(--raised); touch-action: pan-y; cursor: ew-resize; }
  svg { display: block; width: 100%; height: 100%; border-radius: 8px; }
  .mark { position: absolute; right: 4px; transform: translateY(-50%); font-size: 0.72rem; line-height: 1; padding: 1px 3px; border-radius: 3px; background: rgb(246 246 242 / 0.82); color: var(--ink); font-variant-numeric: tabular-nums; pointer-events: none; }
  .rule { position: absolute; top: 0; bottom: 0; width: 1.5px; margin-left: -0.75px; background: var(--ink); opacity: 0.5; pointer-events: none; }
  .dot { position: absolute; width: 16px; height: 16px; margin: -8px 0 0 -8px; border-radius: 50%; background: var(--ink); border: 3px solid var(--mark); pointer-events: none; }
  .axis { display: flex; justify-content: space-between; font-size: 0.8rem; color: var(--muted); margin-top: 3px; font-variant-numeric: tabular-nums; }
</style>
