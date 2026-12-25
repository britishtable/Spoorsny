<script lang="ts">
  /** "Well done": the button for a friend, and who has said it. Shows at once, and goes back if it doesn't go through. */
  import { untrack } from 'svelte';
  import { FriendsError } from '$lib/friends/friends';
  import Faces from './Faces.svelte';
  import PersonRow from './PersonRow.svelte';
  import { loadReactions, setReaction, wellDoneLine, type Reactions, type SocialTarget } from '$lib/friends/social';

  let { target, canReact }: {
    target: SocialTarget;
    /** False on your own hike: then only the line shows. */
    canReact: boolean;
  } = $props();

  const NONE: Reactions = { count: 0, mine: false, people: [] };
  let reactions = $state.raw<Reactions>(NONE);
  let ready = $state(false);
  let sending = $state(false);
  let problem = $state<string | null>(null);

  let asked = 0;
  async function load() {
    const mine = ++asked;
    const got = await loadReactions(target).catch(() => null);
    if (mine !== asked) return;
    // With no answer the button still works: saying it twice is fine, and pressing says what is wrong.
    if (got) reactions = got;
    ready = true;
  }
  let id = $derived(target.id);
  $effect(() => {
    void id;
    untrack(() => { reactions = NONE; ready = false; problem = null; void load(); });
    return () => { asked++; };
  });

  async function press() {
    if (sending) return;
    const before = reactions;
    const on = !before.mine;
    sending = true;
    problem = null;
    asked++; // a load still on its way is out of date
    reactions = { ...before, mine: on, count: Math.max(0, before.count + (on ? 1 : -1)) };
    try {
      await setReaction(target, on);
    } catch (e) {
      reactions = before;
      problem = e instanceof FriendsError ? e.message : 'Something went wrong. Try again.';
    } finally {
      sending = false;
    }
  }

  let line = $derived(wellDoneLine(reactions));
  /** The line names two at most: everyone else is behind "See who". */
  let listed = $state(false);
  let unnamed = $derived(/ others? said well done$/.test(line) && reactions.people.length > 1);
</script>

{#if canReact || line}
  <div class="well-done">
    {#if canReact}
      <button type="button" class="ks-btn" class:ks-btn-primary={reactions.mine} aria-pressed={reactions.mine} disabled={!ready}
        onclick={() => void press()}>Well done</button>
    {/if}
    {#if line}<div class="said"><Faces people={reactions.people} /><p class="line" role="status">{line}</p></div>{/if}
    {#if unnamed}
      <details bind:open={listed}>
        <summary>See who</summary>
        {#if listed}<ul class="ks-group" aria-label="Said well done">
          {#each reactions.people as p (p.id)}<li><PersonRow person={p} linked={p.relation === 'FRIEND'} /></li>{/each}
        </ul>{/if}
      </details>
    {/if}
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}
  </div>
{/if}

<style>
  .well-done { margin: 1rem 0; display: grid; justify-items: start; gap: 0.5rem; }
  .said { display: flex; align-items: center; gap: 0.5rem; min-width: 0; }
  .line { margin: 0; min-width: 0; color: var(--ks-page-muted); line-height: 1.4; overflow-wrap: anywhere; }
  details { width: 100%; }
  summary { width: fit-content; min-height: 44px; display: flex; align-items: center; cursor: pointer; font-weight: 600; color: var(--ks-accent-text); }
  summary:focus-visible { outline: 2px solid var(--ks-focus); outline-offset: 2px; border-radius: var(--ks-radius-row); }
  ul { margin: 0; }
  .error { margin: 0; color: var(--ks-error); }
</style>
