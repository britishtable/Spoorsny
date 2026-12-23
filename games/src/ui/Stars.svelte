<script lang="ts">
  let { n, of = 3 }: { n: number; of?: number } = $props();
</script>

<span class="stars" role="img" aria-label="{n} of {of} stars">
  {#each Array(of) as _, i}
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M10 1.6l2.6 5.4 5.9.8-4.3 4.1 1 5.8L10 14.9l-5.2 2.8 1-5.8L1.5 7.8l5.9-.8z"
        fill={i < n ? 'var(--mark)' : 'none'} stroke={i < n ? '#b98f12' : 'currentColor'} stroke-opacity={i < n ? 1 : 0.35} stroke-width="1.3" stroke-linejoin="round" />
    </svg>
  {/each}
</span>
