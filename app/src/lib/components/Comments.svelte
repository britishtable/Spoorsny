<script lang="ts">
  /**
   * The comments on a hike, oldest first, and the box to add one. The text is shown as it was typed, never as
   * HTML. Your own can be edited and deleted; the hike's owner can delete any; anyone else's can be reported.
   * Shown only to the hike's owner and their friends: nobody else may read it.
   */
  import { tick, untrack } from 'svelte';
  import { blockPerson, blockQuestion, FriendsError, type Person } from '$lib/friends/friends';
  import { sharedDay } from '$lib/friends/hikes';
  import {
    addComment, COMMENT_MAX, countCodePoints, deleteComment, editComment, firstName, loadComments, type Comment, type SocialTarget
  } from '$lib/friends/social';
  import EmptyState from './EmptyState.svelte';
  import PersonMenu from './PersonMenu.svelte';
  import PersonRow from './PersonRow.svelte';
  import ReportDialog from './ReportDialog.svelte';

  let { target, onread = undefined, onblocked = undefined }: {
    target: SocialTarget;
    /** Told each time the comments have come: whether one of them is the reader's own. */
    onread?: (mine: boolean) => void;
    /** Told once somebody has been blocked from here. */
    onblocked?: (personId: string) => void;
  } = $props();

  const COUNTER_FROM = 900;
  const NEED_SIGNAL = 'Comments need signal.';
  /** What to say when something didn't go through: the server's own words, or that there is no signal. */
  const reason = (e: unknown) =>
    e instanceof FriendsError ? (e.status ? e.message : NEED_SIGNAL) : 'Something went wrong. Try again.';

  let view = $state<{ at: 'loading' } | { at: 'offline' } | { at: 'refused'; message: string } | { at: 'here' }>({ at: 'loading' });
  let comments = $state.raw<Comment[]>([]);
  let asked = 0;
  async function load() {
    const mine = ++asked;
    try {
      const got = await loadComments(target);
      if (mine !== asked) return;
      comments = got;
      view = { at: 'here' };
      onread?.(got.some((c) => c.mine));
    } catch (e) {
      if (mine !== asked) return;
      view = e instanceof FriendsError && e.status && e.status < 500 ? { at: 'refused', message: e.message } : { at: 'offline' };
    }
  }
  let id = $derived(target.id);
  $effect(() => {
    void id;
    untrack(() => { comments = []; view = { at: 'loading' }; draft = ''; void load(); });
    return () => { asked++; };
  });

  let heading = $state<HTMLElement>();
  /** Puts focus back on the button that opened a question, or on the heading when its comment has gone. */
  async function settle(opener?: HTMLElement | null) {
    await tick();
    (opener?.isConnected ? opener : heading)?.focus();
  }

  // The box.
  let draft = $state('');
  let sending = $state(false);
  let sendProblem = $state<string | null>(null);
  const tooLong = (s: string) => countCodePoints(s.trim()) > COMMENT_MAX;
  const sendable = (s: string) => s.trim() !== '' && !tooLong(s);
  async function send(e: SubmitEvent) {
    e.preventDefault();
    if (sending || !sendable(draft)) return;
    sending = true;
    sendProblem = null;
    try {
      const made = await addComment(target, draft);
      asked++; // a load still on its way does not have it
      comments = [...comments, made];
      view = { at: 'here' };
      draft = '';
    } catch (err) {
      sendProblem = reason(err);
    } finally {
      sending = false;
    }
  }

  // What is open under one comment: its editor, or a question. One at a time.
  let open = $state<{ kind: 'edit' | 'delete' | 'block'; id: string; opener: HTMLElement } | null>(null);
  let edited = $state('');
  let busy = $state(false);
  let problem = $state<string | null>(null);
  const start = (kind: 'edit' | 'delete' | 'block', c: Comment) => (opener: HTMLElement) => {
    open = { kind, id: c.id, opener };
    problem = null;
    edited = c.body;
  };
  function cancel() {
    const opener = open?.opener;
    open = null;
    void settle(opener);
  }
  async function act(change: () => Promise<void>) {
    if (busy) return;
    busy = true;
    problem = null;
    const opener = open?.opener;
    try {
      await change();
      open = null;
      void settle(opener);
    } catch (e) {
      problem = reason(e);
    } finally {
      busy = false;
    }
  }
  const save = (c: Comment) => act(async () => {
    const saved = await editComment(c.id, edited);
    comments = comments.map((x) => (x.id === c.id ? saved : x));
  });
  const remove = (c: Comment) => act(async () => {
    await deleteComment(c.id);
    drop(c.id);
  });
  const block = (p: Person) => act(async () => {
    await blockPerson(p.id);
    dropPerson(p.id);
  });
  function drop(commentId: string) {
    comments = comments.filter((x) => x.id !== commentId);
  }
  function dropPerson(personId: string) {
    comments = comments.filter((x) => x.person.id !== personId);
    onblocked?.(personId);
  }

  let reporting = $state<{ comment: Comment; opener: HTMLElement } | null>(null);
  async function closeReport() {
    const opener = reporting?.opener;
    reporting = null;
    await settle(opener);
  }
</script>

{#snippet counter(s: string)}
  {#if countCodePoints(s) >= COUNTER_FROM}
    <p class="counter" class:over={tooLong(s)}>{countCodePoints(s)} of 1,000</p>
  {/if}
{/snippet}

<section class="comments" aria-labelledby="comments-title">
  <h2 id="comments-title" tabindex="-1" bind:this={heading}>Comments</h2>
  {#if view.at === 'loading'}
    <p class="ks-muted" role="status">Loading…</p>
  {:else if view.at === 'offline'}
    <EmptyState text={NEED_SIGNAL} action={{ label: 'Try again', run: () => void load() }} />
  {:else if view.at === 'refused'}
    <p class="error" role="alert">{view.message}</p>
  {:else if comments.length === 0}
    <p class="ks-muted">No comments yet.</p>
  {:else}
    <ul aria-label="Comments">
      {#each comments as c (c.id)}
        {@const name = firstName(c.person.displayName)}
        {@const here = open?.id === c.id ? open : null}
        <li>
          <!-- A name leads to a profile for a friend's comment or your own. Someone met in the comments didn't ask to be found. -->
          <PersonRow person={{ ...c.person, mutualFriends: 0 }} linked={c.mine || c.person.relation === 'FRIEND'}>
            <PersonMenu person={c.person} about={c.mine ? 'your comment' : `${c.person.displayName}'s comment`} blockLabel="Block {name}"
              onedit={c.mine && !c.hidden ? start('edit', c) : undefined} ondelete={c.canDelete ? start('delete', c) : undefined}
              onblock={c.mine ? undefined : start('block', c)}
              onreport={c.mine ? undefined : (opener) => { open = null; reporting = { comment: c, opener }; }} />
          </PersonRow>
          {#if here?.kind === 'edit'}
            <form class="edit" onsubmit={(e) => { e.preventDefault(); if (sendable(edited)) void save(c); }}>
              <!-- svelte-ignore a11y_autofocus -->
              <textarea class="ks-input" rows="3" aria-label="Edit your comment" autofocus bind:value={edited}></textarea>
              {@render counter(edited)}
              <div class="pair">
                <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" onclick={cancel}>Cancel</button>
                <button type="submit" class="ks-btn ks-btn-small ks-btn-primary" disabled={busy || !sendable(edited)}>Save</button>
              </div>
            </form>
          {:else}
            <p class="body">{c.body}</p>
          {/if}
          <p class="when">{sharedDay(c.date)}{c.edited ? ' · edited' : ''}</p>
          {#if c.hidden}<p class="when">Hidden by Spoorsny. Only you can see it.</p>{/if}
          {#if here && here.kind !== 'edit'}
            {@const blocking = here.kind === 'block'}
            <div class="ask" role="group" aria-label={blocking ? `Block ${c.person.displayName}` : 'Delete comment'}>
              <p>{blocking
                ? blockQuestion(c.person.displayName)
                : c.mine ? 'Delete this comment?' : `Delete this comment? ${name} won't be told.`}</p>
              <div class="pair">
                <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" onclick={cancel}>Cancel</button>
                <button type="button" class="ks-btn ks-btn-small ks-btn-danger" disabled={busy}
                  onclick={() => void (blocking ? block(c.person) : remove(c))}>{blocking ? 'Block' : 'Delete'}</button>
              </div>
            </div>
          {/if}
          {#if here && problem}<p class="error" role="alert">{problem}</p>{/if}
        </li>
      {/each}
    </ul>
  {/if}

  {#if view.at === 'here' || view.at === 'offline'}
    <form class="write" onsubmit={(e) => void send(e)}>
      <textarea class="ks-input" rows="3" aria-label="Write a comment" placeholder="Write a comment" bind:value={draft}></textarea>
      {@render counter(draft)}
      {#if sendProblem}<p class="error" role="alert">{sendProblem}</p>{/if}
      <button type="submit" class="ks-btn ks-btn-primary" disabled={sending || !sendable(draft)}>Send</button>
    </form>
  {/if}
</section>

{#if reporting}
  <ReportDialog target={{ type: 'COMMENT', id: reporting.comment.id, label: `${reporting.comment.person.displayName}'s comment` }}
    blockUserId={reporting.comment.person.id} onclose={() => void closeReport()}
    onsent={({ blocked }) => {
      if (!reporting) return;
      drop(reporting.comment.id);
      if (blocked) dropPerson(reporting.comment.person.id);
    }} />
{/if}

<style>
  .comments { margin: 1.5rem 0 1rem; }
  h2 { font-size: var(--ks-text-lg); margin: 0.25rem 0 0.5rem; }
  ul { margin: 0 0 1rem; padding: 0; list-style: none; }
  li { padding: 0.75rem 0; }
  li + li { border-top: 1px solid var(--ks-page-line); }
  /* As it was typed: line breaks kept, a long word broken, and stacked marks kept inside their own comment. */
  .body { margin: 0.35rem 0 0; line-height: 1.45; white-space: pre-wrap; overflow-wrap: anywhere; overflow: hidden; }
  .when { margin: 0.25rem 0 0; font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
  .edit, .write { display: grid; gap: 0.5rem; }
  .edit { margin-top: 0.35rem; }
  .write .ks-btn { justify-self: end; }
  textarea { resize: vertical; line-height: 1.4; padding-top: 0.6rem; }
  .counter { margin: 0; justify-self: end; font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
  .counter.over { color: var(--ks-error); }
  .ask { margin-top: 0.6rem; }
  .ask p { margin: 0 0 0.6rem; line-height: 1.4; }
  .pair { display: flex; gap: 0.6rem; justify-content: flex-end; }
  .error { margin: 0.4rem 0 0; color: var(--ks-error); }
</style>
