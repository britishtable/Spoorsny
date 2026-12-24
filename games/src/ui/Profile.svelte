<script lang="ts">
  import type { Sample } from '../engine/golf';
  /** The walk from the side: height against distance, coloured by how hard each stretch was. */
  let { samples }: { samples: Sample[] } = $props();
  const W = 360, H = 64, HARD = ['var(--easy)', 'var(--steep)', 'var(--harsh)'];
  const shape = $derived.by(() => {
    const total = samples[samples.length - 1].m || 1;
    let lo = Infinity, hi = -Infinity;
    for (const s of samples) { if (s.z < lo) lo = s.z; if (s.z > hi) hi = s.z; }
    const span = Math.max(60, hi - lo);
    const X = (s: Sample) => (s.m / total) * W, Y = (s: Sample) => H - 4 - ((s.z - lo) / span) * (H - 10);
    const runs: { d: string; c: string }[] = [];
    for (let i = 1; i < samples.length; i++) {
      const c = HARD[samples[i].hard], last = runs[runs.length - 1];
      const seg = `L${X(samples[i]).toFixed(1)} ${Y(samples[i]).toFixed(1)}`;
      if (last && last.c === c) last.d += seg;
      else runs.push({ c, d: `M${X(samples[i - 1]).toFixed(1)} ${Y(samples[i - 1]).toFixed(1)}${seg}` });
    }
    const area = `M0 ${H}` + samples.map((s) => `L${X(s).toFixed(1)} ${Y(s).toFixed(1)}`).join('') + `L${W} ${H}Z`;
    return { runs, area, lo: Math.round(lo), hi: Math.round(hi) };
  });
</script>

<figure>
  <svg viewBox="0 0 {W} {H}" preserveAspectRatio="none" role="img" aria-label="Your walk from the side, from {shape.lo} m to {shape.hi} m">
    <path d={shape.area} fill="var(--raised)" />
    {#each shape.runs as r}<path d={r.d} fill="none" stroke={r.c} stroke-width="3" stroke-linejoin="round" vector-effect="non-scaling-stroke" />{/each}
  </svg>
  <figcaption>
    <span><i style:background="var(--easy)"></i>easy going</span>
    <span><i style:background="var(--steep)"></i>steep</span>
    <span><i style:background="var(--harsh)"></i>very steep or rough</span>
  </figcaption>
</figure>

<style>
  figure { margin: 0; }
  svg { display: block; width: 100%; height: 64px; border-radius: 8px; }
  figcaption { display: flex; gap: 12px; flex-wrap: wrap; font-size: 0.78rem; color: var(--muted); margin-top: 4px; }
  i { display: inline-block; width: 14px; height: 4px; border-radius: 2px; margin-right: 5px; vertical-align: middle; }
</style>
