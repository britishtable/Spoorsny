<script lang="ts">
  /** Shown in place of the hikes and routes while they could not be moved to how this version keeps them (library/move-stores.ts). */
  import { exportAll, handOver } from '$lib/journal/export-all';
  import { moveStores } from '$lib/library/move-stores';

  let busy = $state<'again' | 'export' | null>(null);
  let said = $state<{ text: string; wrong: boolean } | null>(null);

  async function run(what: 'again' | 'export', wrong: string, act: () => Promise<string | null>): Promise<void> {
    if (busy) return;
    busy = what;
    said = null;
    try {
      const text = await act();
      if (text) said = { text, wrong: false };
    } catch {
      said = { text: wrong, wrong: true };
    } finally {
      busy = null;
    }
  }
  // Done, this is no longer shown: the app's start reads the hikes and the page has them (library/start.ts).
  const again = () => run('again', "It still couldn't be finished.", async () => {
    if ((await moveStores()) !== 'done') throw new Error('not moved');
    return null;
  });
  const save = () => run('export', "Couldn't export your data. Try again.", async () => {
    const { json, leftOut } = await exportAll();
    await handOver(json);
    return leftOut === 0 ? null : leftOut === 1 ? "1 hike or route line isn't on this device, so it's not in the file." : `${leftOut} hike or route lines aren't on this device, so they're not in the file.`;
  });
</script>

<section class="failed" aria-labelledby="mf-title">
  <h2 id="mf-title">The update could not be finished</h2>
  <p>The hikes and routes to follow on this device are safe, but this version can't show them yet, and nothing syncs until it can. You can still record: the recording waits on the map until it can be saved.</p>
  <button type="button" class="ks-btn ks-btn-primary ks-btn-wide" disabled={busy !== null} onclick={() => void again()}>{busy === 'again' ? 'Trying…' : 'Try again'}</button>
  <button type="button" class="ks-btn ks-btn-wide" disabled={busy !== null} onclick={() => void save()}>{busy === 'export' ? 'Exporting…' : 'Export everything'}</button>
  {#if said}<p class:error={said.wrong} role={said.wrong ? 'alert' : 'status'}>{said.text}</p>{/if}
</section>

<style>
  .failed { display: grid; gap: 0.75rem; }
  h2 { margin: 0; font-size: var(--ks-text-lg); line-height: 1.25; }
  p { margin: 0; line-height: 1.4; }
  .error { color: var(--ks-error); }
</style>
