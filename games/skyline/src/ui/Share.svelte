<script lang="ts">
  import { shareText, type Mark } from '../engine/rules';
  let { day, marks, primary = false }: { day: number; marks: Mark[]; primary?: boolean } = $props();
  let said = $state('');
  async function share() {
    const text = shareText(day, marks);
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ text });
      else { await navigator.clipboard.writeText(text); said = 'Copied'; setTimeout(() => (said = ''), 2000); }
    } catch (e) { if ((e as Error).name !== 'AbortError') { said = 'Could not copy'; setTimeout(() => (said = ''), 2500); } }
  }
</script>
<button class={['btn', primary && 'btn-primary']} onclick={share}><span aria-live="polite">{said || 'Share'}</span></button>
