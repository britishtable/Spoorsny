<script lang="ts">
  import { base } from '$app/paths';
  // Every claim on this page was checked against the code and the Premium design on the date below.
  // When what is sold, or how, changes, this page changes with it, the date moves, and the earlier
  // wording is listed under "Earlier versions".
  const UPDATED = '2 January 2027';
  const MAIL = 'developer@studenttrove.co.za';
</script>

<svelte:head><title>Terms of use · Spoorsny</title></svelte:head>

<div class="ks-page policy">
  <h1>Terms of use</h1>
  <p class="ks-muted">Last updated {UPDATED}</p>

  <p>Spoorsny is a hiking app and website made by Student Trove in South Africa. These are the terms
    for using it, written to be read. By using Spoorsny you agree to them. Write to
    <a href="mailto:{MAIL}">{MAIL}</a> about anything here. The
    <a href="{base}/privacy">privacy policy</a> says what we keep about you.</p>

  <h2>Maps and guides are an aid</h2>
  <p>The maps, route lines, descriptions, distances, times, forecasts and closure notices are there to
    help you plan and find your way. They can be wrong or out of date: paths wash away, gates close,
    weather turns. They are not a guarantee that a route is safe, open or as described.</p>
  <ul>
    <li>You decide whether a hike is within what you and your group can do, and you hike at your own
      risk.</li>
    <li>A route being shown does not mean you may walk it. Some land needs a permit or the owner's
      leave, and it is yours to get.</li>
    <li>A phone can run flat, break or lose its position. Don't rely on Spoorsny alone: tell someone
      your plan and carry what the mountain asks for.</li>
  </ul>
  <p>Nothing here takes away a right the Consumer Protection Act gives you.</p>

  <h2>Your account</h2>
  <ul>
    <li>Most of Spoorsny works without an account. One is needed to sync, to have friends, and to
      write reviews and reports.</li>
    <li>Keep your password to yourself. What is done from your account is taken to be done by you.</li>
    <li>You can delete your account at any time on the Account page. The privacy policy says what is
      removed and when.</li>
  </ul>

  <h2>What you post</h2>
  <p>The hikes, photos, notes, comments, reviews and reports you post stay yours.</p>
  <ul>
    <li>You give us leave to store them and to show them to the people you chose: only you, your
      friends, or everyone. That leave is for running Spoorsny and nothing else. It isn't exclusive,
      and it ends when you delete the thing or your account.</li>
    <li>We don't sell what you post, use it in adverts, or pass it on for training AI.</li>
    <li>Reviews and reports on a route are shown to everyone, with your name as it is on your
      profile, because they are there to help other hikers.</li>
    <li>Post only what is yours to post, and nothing unlawful, hateful, harassing or misleading about
      a route's condition. Don't post other people's private details.</li>
    <li>We may hide or remove something that breaks these terms, and close an account that keeps
      doing so. You can report a person or a photo from where they are shown, or write to us about
      anything else.</li>
  </ul>

  <h2>Route descriptions</h2>
  <p>Many route descriptions come from Mountain Meanders and are shared under the Creative Commons
    Attribution-ShareAlike 2.5 South Africa licence, unaltered and credited where they are shown. Map
    data comes from OpenStreetMap contributors and other open sources, credited on the map.</p>

  <h2 id="premium">Premium</h2>
  <p>Spoorsny works without paying. Premium is a subscription that adds to it: every offline region
    with its updates, 100 photos on a hike and 5 GB for them all, and a supporter badge beside your
    name. It is sold by Student Trove.</p>
  <ul>
    <li><strong>Plans and prices.</strong> R49 a month or R399 a year, in rand, with VAT included where
      it applies. The price you are shown before you pay is the price you pay. A subscription renews
      at the end of each month or year until you cancel it.</li>
    <li><strong>The free week.</strong> Seven days free, once per person. You give a payment method at
      the start, and the first charge is on day 7 unless you cancel before then. We email you two
      days before it.</li>
    <li><strong>Cancelling.</strong> A subscription bought in the Android app is cancelled in Google
      Play, under Payments and subscriptions; the Premium page in the app takes you there. The time
      you have paid for runs to its end.</li>
    <li><strong>Refunds.</strong> You can have a full refund within 7 days of any payment. On a yearly
      plan cancelled part-way you can have the unused whole months back. A subscription bought
      through Google Play is refunded through Google Play; write to us and we'll see it through.
      Money is returned within 30 days, to where it came from.</li>
    <li><strong>Reminders.</strong> We email you before a free week's first charge, and before each
      yearly renewal with the date, the price and how to cancel.</li>
    <li><strong>A payment that fails.</strong> You have 7 days to put it right, and Premium carries on
      meanwhile. After that it ends.</li>
    <li><strong>When Premium ends.</strong> Nothing of yours is deleted. Your free offline map keeps
      working. The other maps on your phone work for 7 more days and are then paused: they stay on
      the phone and come back at once if you subscribe again. A hike with more than 20 photos keeps
      them all; you can't add more to it.</li>
    <li><strong>One subscription per account.</strong> If two are bought by mistake, write to us and
      the second is refunded.</li>
    <li><strong>Fair use.</strong> Photo storage is for photos of your hikes. The limits are 20 photos
      on a hike and 500 MB without Premium, 100 and 5 GB with it.</li>
    <li><strong>Closed testers.</strong> An account that took part in the closed test is offered
      R299 a year, for as long as it stays subscribed.</li>
  </ul>

  <h2>Changes</h2>
  <p>If a price or these terms change in a way that affects you, we email you at least 30 days
    before. A new price applies only from your next renewal. Earlier wording is listed below.</p>

  <h2>Complaints</h2>
  <p>Write to us first at <a href="mailto:{MAIL}">{MAIL}</a>. If
    we can't settle it, you can go to the National Consumer Commission, and for anything about your
    personal information to the Information Regulator. South African law applies to these terms.</p>

  <h2>Earlier versions</h2>
  <ul>
    <li>2 January 2027: First version.</li>
  </ul>
</div>

<style>
  .policy { max-width: 42rem; line-height: 1.55; }
  .policy h2 { margin: 1.75rem 0 0.4rem; font-size: var(--ks-text-lg); }
  .policy p { margin: 0 0 0.75rem; }
  .policy ul { margin: 0 0 0.75rem; padding-left: 1.2rem; display: grid; gap: 0.45rem; }
  .policy a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
</style>
