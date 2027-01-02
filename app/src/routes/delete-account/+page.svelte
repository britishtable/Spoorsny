<script lang="ts">
  import { base } from '$app/paths';
  // The page Google Play links to for deleting a Spoorsny account and its data. What it says is
  // removed and kept must match the privacy policy's "Seeing, correcting and deleting your data"
  // and "How long we keep it": change them together.
  const MAIL = 'developer@studenttrove.co.za';
</script>

<svelte:head><title>Delete your Spoorsny account · Spoorsny</title></svelte:head>

<div class="ks-page policy">
  <h1>Delete your Spoorsny account</h1>
  <p>Spoorsny is a hiking app and website made by Student Trove. You can delete your account, and
    what it holds, yourself at any time. It takes effect at once.</p>

  <h2>How to delete your account</h2>
  <ol>
    <li>Open the <a href="{base}/account">account page</a>, on this website or in the app under
      Menu, then Account.</li>
    <li>Sign in.</li>
    <li>Choose "Delete account".</li>
    <li>Choose whether your reviews and reports are removed too, enter your password, and choose
      "Delete my account".</li>
  </ol>
  <p>If you can't sign in, write to <a href="mailto:{MAIL}">{MAIL}</a> from the email address of your
    account and we'll delete it for you.</p>

  <h2>What is deleted</h2>
  <ul>
    <li>Your account: your name, email address and profile picture.</li>
    <li>Every hike and route to follow saved to your account, with its line, photos and notes.</li>
    <li>The places you've ticked.</li>
    <li>Your friendships, requests, blocks and invite links.</li>
    <li>Your comments and reactions, and those on your hikes.</li>
    <li>Your reviews and reports, if you choose to remove them.</li>
  </ul>

  <h2>What is kept</h2>
  <ul>
    <li>Reviews and reports you choose to leave stay for other hikers under the name "Former
      member", with nothing linking them to you except what you wrote in them.</li>
    <li>Reports you made about other people, and reports others made about you, are kept so we can
      still act on them. They are no longer linked to your account.</li>
    <li>The records of a Premium subscription are kept, without your name or email address, for as
      long as tax law requires.</li>
    <li>Copies in the database's backups are gone within 30 days.</li>
    <li>Hikes and routes to follow on your own phone or in your own browser are not touched: delete
      them there, or remove the app.</li>
  </ul>

  <h2>Premium</h2>
  <p>Premium is billed by Google Play. We ask Google Play to cancel it when your account is deleted.
    To be certain you aren't charged again, cancel it in Google Play as well.</p>

  <h2>Deleting some of your data and keeping your account</h2>
  <p>You can delete any hike, route to follow, photo, note or comment on its own, in the app
    or on the website, and it is removed from your account at once. For anything else, such as a
    single review, write to
    <a href="mailto:{MAIL}">{MAIL}</a>.</p>

  <p>The <a href="{base}/privacy">privacy policy</a> has the rest.</p>
</div>

<style>
  .policy { max-width: 42rem; line-height: 1.55; }
  .policy h2 { margin: 1.75rem 0 0.4rem; font-size: var(--ks-text-lg); }
  .policy p { margin: 0 0 0.75rem; }
  .policy ul, .policy ol { margin: 0 0 0.75rem; padding-left: 1.2rem; display: grid; gap: 0.45rem; }
  .policy a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
</style>
