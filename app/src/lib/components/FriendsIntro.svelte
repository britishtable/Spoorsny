<script lang="ts">
  /** The first visit to Friends: whether other hikers may find this account by name. Asked once. */
  import { setSearchable, markFriendsIntroSeen } from '$lib/account/session';

  let on = $state(false);
  let saving = $state(false);
  let problem = $state<string | null>(null);

  async function proceed() {
    if (saving) return;
    saving = true;
    problem = null;
    try {
      await setSearchable(on);
      await markFriendsIntroSeen();
    } catch (e) {
      problem = e instanceof Error && e.message ? e.message : "Couldn't save that. Try again.";
    } finally {
      saving = false;
    }
  }
</script>

<section class="intro" aria-labelledby="intro-title">
  <h2 id="intro-title">Can people find you by name?</h2>
  <p class="ks-row-about">If you switch this on, other hikers can search for your name and ask to be your friend. If you leave it off, only people you give your invite link to can add you. You can change this in Settings at any time.</p>
  <label class="choice">
    <span>Let people find me by name</span>
    <input type="checkbox" role="switch" class="ks-switch" bind:checked={on} />
  </label>
  <button type="button" class="ks-btn ks-btn-primary ks-btn-wide" disabled={saving} onclick={() => void proceed()}>Continue</button>
  {#if problem}<p class="error" role="alert">{problem}</p>{/if}
</section>

<style>
  .intro { display: grid; gap: 0.9rem; padding: 1.1rem 1rem; background: var(--ks-page-raised); border-radius: var(--ks-radius-card); }
  h2 { margin: 0; font-size: var(--ks-text-lg); line-height: 1.25; }
  .ks-row-about { margin: 0; }
  .choice { display: flex; align-items: center; justify-content: space-between; gap: 1rem; font-weight: 600; }
  .error { margin: 0; color: var(--ks-error); font-size: var(--ks-text-md); }
</style>
