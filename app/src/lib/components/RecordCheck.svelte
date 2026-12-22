<script lang="ts">
  /**
   * Shown when Record is tapped and something on the phone could leave gaps in the track:
   * what it is, in plain words, and the way to put it right. Recording anyway is always
   * offered. An item put right stays in view, marked done, so the hiker sees it worked.
   */
  import { untrack } from 'svelte';
  import { needsAttention, type RecordingHealth } from '$lib/track/health';

  let { health, onrecord, oncancel, onallow, onbattery, onrecheck }: {
    health: RecordingHealth;
    onrecord: () => void;
    oncancel: () => void;
    onallow: () => void;
    onbattery: () => void;
    /** The hiker may have changed a setting elsewhere: read the phone again. */
    onrecheck?: () => void;
  } = $props();

  // What needed attention when the sheet opened: these are the items it shows throughout.
  const first = untrack(() => ({ ...health }));
  let ready = $derived(!needsAttention(health));
  const back = () => {
    if (document.visibilityState === 'visible') onrecheck?.();
  };
</script>

<svelte:document onvisibilitychange={back} />
<svelte:window onfocus={back} />

<div class="scrim">
  <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="record-check-title">
    <h2 id="record-check-title">Before you record</h2>
    <ul>
      {#if !first.batteryUnrestricted}
        <li class:done={health.batteryUnrestricted}>
          {#if health.batteryUnrestricted}
            <p><span class="tick" aria-hidden="true">✓</span> Battery use is unrestricted.</p>
          {:else}
            <p><strong>Set battery use to Unrestricted.</strong> Otherwise your phone may pause Spoorsny with the screen off and leave gaps in the track.</p>
            <p class="how">In the page that opens: Battery, then Unrestricted.</p>
            <button type="button" onclick={onbattery}>Open battery settings</button>
          {/if}
        </li>
      {/if}
      {#if !first.notifications}
        <li class:done={health.notifications}>
          {#if health.notifications}
            <p><span class="tick" aria-hidden="true">✓</span> Notifications are allowed.</p>
          {:else}
            <p><strong>Allow notifications,</strong> so you can see that Spoorsny is recording and stop it without opening the app.</p>
            <button type="button" onclick={onallow}>Allow notifications</button>
          {/if}
        </li>
      {/if}
      {#if first.powerSave}
        <li class:done={!health.powerSave}>
          {#if health.powerSave}
            <p><strong>Power saving is on. It can pause location with the screen off.</strong> Turn it off in the phone's quick settings for a complete track.</p>
          {:else}
            <p><span class="tick" aria-hidden="true">✓</span> Power saving is off.</p>
          {/if}
        </li>
      {/if}
    </ul>
    <div class="actions">
      <button type="button" class="plain" onclick={oncancel}>Cancel</button>
      <button type="button" class="go" onclick={onrecord}>{ready ? 'Record' : 'Record anyway'}</button>
    </div>
  </div>
</div>

<style>
  .scrim {
    position: absolute; inset: 0; z-index: 30; display: flex; align-items: flex-end; justify-content: center;
    background: rgb(12 20 16 / 0.35);
  }
  .sheet {
    width: 100%; max-width: 30rem; max-height: 92%; overflow-y: auto; margin: 8px; box-sizing: border-box;
    margin-bottom: calc(8px + env(safe-area-inset-bottom, 0px));
    background: var(--ks-surface, #fafaf7); color: var(--ks-ink, #1b2420); border-radius: 18px;
    padding: 1rem 1rem 1.1rem; box-shadow: 0 10px 30px rgb(12 20 16 / 0.3);
  }
  h2 { margin: 0 0 0.4rem; font-size: var(--ks-text-lg); }
  ul { list-style: none; margin: 0; padding: 0; }
  li { padding: 0.7rem 0; border-top: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
  li:first-child { border-top: 0; }
  p { margin: 0; font-size: var(--ks-text-md); line-height: 1.4; }
  .how { margin-top: 0.3rem; font-size: var(--ks-text-sm); color: var(--ks-muted, #5d6862); }
  .done p { color: var(--ks-muted, #5d6862); }
  .tick { color: #2e7d32; font-weight: 700; }
  button {
    min-height: 48px; padding: 0 1rem; font: inherit; font-size: var(--ks-text-md); box-sizing: border-box;
    border: 1px solid color-mix(in srgb, currentColor 30%, transparent); border-radius: 0.5rem;
    background: transparent; color: inherit;
  }
  li button { margin-top: 0.6rem; }
  .actions { display: flex; justify-content: flex-end; gap: 0.6rem; margin-top: 0.6rem; }
  .plain { border-color: transparent; }
  .go { background: var(--ks-record); border-color: var(--ks-record); color: #fff; font-weight: 600; }
</style>
