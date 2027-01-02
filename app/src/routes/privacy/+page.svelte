<script lang="ts">
  import { base } from '$app/paths';
  // Every claim on this page was checked against the code on the date below. When what the app
  // keeps or sends changes, this page changes with it and the date moves.
  const UPDATED = '2 January 2027';
  const MAIL = 'developer@studenttrove.co.za';
</script>

<svelte:head><title>Privacy policy · Spoorsny</title></svelte:head>

<div class="ks-page policy">
  <h1>Privacy policy</h1>
  <p class="ks-muted">Last updated {UPDATED}</p>

  <p>Spoorsny is a hiking app and website made by Student Trove in South Africa. This page says what
    it keeps about you, why, and how to see it or remove it. Student Trove is the responsible party
    under the Protection of Personal Information Act (POPIA). Write to
    <a href="mailto:{MAIL}">{MAIL}</a> about anything here.</p>

  <h2>Without an account</h2>
  <p>You can use everything except syncing, friends, reviews and reports without an account. What you
    log, write or record then stays on your device:</p>
  <ul>
    <li>Hikes with their lines, unsaved recordings, routes to follow, route notes and settings are kept
      on your device only. On Android they are left out of the phone's cloud backup.</li>
    <li>If you open a friend's invite link before signing in, your browser or phone keeps the link
      for up to an hour, so it can finish once you've signed in. It isn't sent to us until then.</li>
    <li>Your position is used on the device to show where you are and to record a hike. It is not
      sent to us.</li>
    <li>There are no adverts and no tracking. The website counts visits with Cloudflare Web Analytics,
      which uses no cookies and does not follow you between sites or visits; the Android app does not.</li>
  </ul>
  <p>The app and the website still ask our servers for what they show you. Like any request, each
    carries your internet address. None says who you are.</p>
  <ul>
    <li><strong>Pages and maps.</strong> The website's pages come from spoorsny.app, and so do the
      app's closures, notices and list of maps. The maps come from tiles.spoorsny.app, a piece at a
      time, so those requests show which part of the map is on your screen or being downloaded.</li>
    <li><strong>The forecast.</strong> Our server is asked for the weather at a place on the map and
      its height: the middle of the region you are viewing, or the top of a route you open.</li>
    <li><strong>A route's reviews and reports.</strong> When you open a route's page, our server is
      asked for what other hikers have posted about that route.</li>
    <li><strong>Crash reports.</strong> If something goes wrong, a <a href="#crash-reports">crash
      report</a> is sent, unless you turn that off.</li>
  </ul>

  <h2 id="crash-reports">Crash reports</h2>
  <p>When the app or website hits an error, it sends us a report so we can fix it, with or without
    an account. This is on unless you turn it off.</p>
  <ul>
    <li><strong>An error in the app or on the website</strong> sends the error and where in the code
      it happened, the kind of screen you were on (such as /route/[id], never the full address), your
      browser or phone model and its system version, the app version if it came from the app, and a
      short trail of what was done just before, such as screens opened and buttons tapped.</li>
    <li>From those reports we strip out positions, hike and route lines, notes, email addresses, names, account
      details and IP addresses before sending, and a report that can't be made safe is not sent.</li>
    <li><strong>A crash or freeze of the Android app itself</strong> is sent directly by Sentry's
      Android software, without that stripping. It carries what failed; details of the phone such as
      its model, Android version, memory, storage and battery state, screen size, language and time
      zone; a trail of recent app and phone events, such as screens opened, the app going to the
      background, and the connection or battery changing; and a random number made for this
      installation that isn't linked to your account. We don't add your position, email address,
      account or IP address to it.</li>
    <li>On Android, a report of an error in the app can carry those phone details, phone events and
      random number too.</li>
    <li>We don't record your screen, time how the app performs, or send anything just because you
      open or use the app.</li>
  </ul>
  <p>Reports go to Sentry, which stores them for us in the European Union and keeps them for 30 days.
    Like any server, Sentry sees the internet address a report comes from.</p>
  <p>Our server reports its own errors to Sentry too: the error, where in the code it happened, and
    its message with anything personal replaced. Nothing about the request that caused it is sent: no
    internet address, account, position or content. These come from our server, not from your phone or
    browser, so the switch below doesn't control them.</p>
  <p>To stop them, go to Settings and switch off "Send crash reports". Sending stops at once; on the phone,
    the part that reports crashes of the Android app itself stays off from the next time the app
    starts.</p>
  <p>If you installed the app from Google Play, Google also counts its crashes and freezes and shows
    us the figures (Android vitals). Our switch doesn't control that. Your phone's own Google setting,
    "Usage &amp; diagnostics", does.</p>

  <h2>With an account</h2>
  <p>An account lets your hikes sync between devices and lets you post reviews and reports. We keep:</p>
  <ul>
    <li><strong>Your email address and display name.</strong> The email is how you sign in, and
      where we send a link to confirm it is yours, and one if you forget your password. We do not send marketing email.</li>
    <li><strong>Your password,</strong> stored only as a one-way hash that we cannot read back.</li>
    <li><strong>Sign-in tokens,</strong> so you stay signed in. They are stored hashed and stop
      working after 60 days without use.</li>
    <li><strong>The hikes you log:</strong> the route, the date, your notes, your plan and the start
      and finish times. Each hike is shared as you choose: "Just me", "Friends" (the default for new
      hikes) or "Everyone". That choice is a setting kept with the hike. Hikes
      logged by hand used to be shown to nobody else, whatever was chosen: one logged then, or in an older
      version of the app, stays yours alone until you choose again. Your notes are always private.
      The description is the part other people read. Your notes on a hike and your notes on a route
      are never shown to anyone.</li>
    <li><strong>The lines of your hikes, and your routes to follow.</strong> A recording is kept as the
      line of its hike, or with your routes to follow if it has no hike. Routes to follow are a list of
      their own. Once you're signed in and have confirmed your email address, both are kept with your
      account, so a new phone gets them back. Only you can see your routes to follow. A hike's line is shown to the people you share that hike with, with at least 300
      metres around where it starts and ends left off, if you turn that on. You can move where a hike
      starts and ends. The rest of the recording is kept on your account, and only you can get it. The files are stored with
      Cloudflare and deleted when you delete them or your account.</li>
    <li><strong>Your photos.</strong> When you add a photo to a hike, the app makes a smaller copy of it
      on your phone or in your browser, without the location and camera details the original carries,
      and only that copy is uploaded. The original stays where it was. The photo is pinned on your
      hike's line where you were when you took it, worked out on your device from the time (or, failing
      that, the place) it was taken. With the photo we keep the time it was taken, its description, its pin
      and its size. Photos are kept where your lines are kept, and deleted when you delete them, their hike
      or your account; copies on your phone or in your browser stay there until you delete them there. A
      photo is shown to the people who can see its hike.</li>
    <li><strong>A picture of the map of each hike with a line,</strong> showing only the line that the
      people you share the hike with can see; it is kept where your lines are kept, replaced when you
      change what they can see, and deleted with the hike or your account.</li>
    <li><strong>Your profile picture,</strong> if you add one. The app makes a small square copy on your
      phone or in your browser, without the location and camera details the original carries, and only
      that copy is uploaded. It is kept where your lines are kept, and deleted when you change it,
      remove it or delete your account.</li>
    <li><strong>The places you've been.</strong> When you end a hike with a line, we tick the
      described places its line passes within about 50 metres (100 for peaks and viewpoints). You can
      also tick a place yourself, with a date, a few words and photos, and remove any tick. Your ticks
      are kept with your account. For now only you can see them and the photos you add to them: a friend
      who opens your hike isn't told which places it ticked. If friends are ever to see the places
      you've been, this page will say so before that happens.</li>
    <li><strong>Reviews and reports you choose to post.</strong> See the next section.</li>
    <li><strong>The comments you write and the hikes you've said well done on,</strong> and when. We also
      keep when you last looked at what was said on a hike, and at the news that a friend request was
      accepted, so that nothing is shown to you as new twice. See
      <a href="#reactions-and-comments">Reactions and comments</a>.</li>
    <li><strong>Friends and blocks.</strong> Your friends, which of you asked, the friend requests you've sent and
      received, the people you've blocked, your invite links (stored in a form we can't read back),
      and any reports you make about other people or their reviews, hikes, photos or comments. Your current invite link is also kept on
      your phone or browser, so the QR code can be shown again.</li>
    <li><strong>Your Premium,</strong> if you have it or have had it. See <a href="#premium">Premium</a>.</li>
  </ul>
  <p>We keep this because you asked us to, by creating the account, and for no other purpose. We do
    not sell it or share it for anyone's marketing.</p>

  <h2>What other people can see</h2>
  <ul>
    <li><strong>A review</strong> appears on the route's page with your display name, the month of
      the hike, your answers and anything you wrote.</li>
    <li><strong>A report</strong> (a fallen tree, a closure, a fire) appears on the route with your
      display name, the category, your note, the time, and a place on the map if you chose to add one.</li>
    <li><strong>Your friends</strong> can see your display name, and the hikes you've ended and
      shared with Friends or Everyone: the route or title, the day, the distance, climb and time, your
      description, your review, your photos and where on the line each was taken, and the line itself.
      A hike you logged by hand is marked so. With no line it has no distance, climb, time or line of
      its own: if it was on one of our routes, they see the route's line instead.
      If you have moved where a hike starts or ends, the line, distance, climb and time they see are of the
      part between. A photo taken outside that part is still shown, without its place. Friends are never shown when a photo was taken.
      When "Hide where it starts and ends" is on for a hike (it is off unless you turn it on), at least 300
      metres around where the line starts and ends is left off the line they see. The hidden area is
      not centred on the spot, and it stays the same for every hike you start or end there, so that
      where the line stops doesn't show exactly where you were. A photo taken inside it is shown
      without its place, and the distance and climb they see are for the part of the line that
      is shown. The time they see is the whole hike's, from start to finish. While it is off for a hike, the people you share that hike with see exactly where
      it starts and ends. We keep each hidden area with your account, and the spot it was made for,
      which nobody else is shown. We forget the spot when you delete the last line that uses it, or move that line's start or end away from it, and
      the area when you delete your account. They never see your notes, a hike you haven't ended,
      one logged for a day still to come, where you are
      now, the times you set out and got back, or a hike set to Just me.</li>
    <li><strong>Any signed-in member</strong> who has confirmed their email address and reaches your
      profile (from a search, if you've switched that on, a friend request you sent them, or a hike
      you've shared with Everyone) sees your display name, your picture, and the hikes you've shared with Everyone, with figures added up from those
      alone. <strong>Your friends</strong> also see what you've shared with Friends. The figures add up what
      each person is shown of each hike, so they leave out hidden ends too. Nobody who isn't signed in
      sees a profile. Your picture is also shown beside your name in search results and friends lists, on
      your hikes, and beside what you say on a friend's hike.</li>
    <li><strong>Links to your picture and photos.</strong> The app shows them to someone else through a
      link made for that person. It works for up to an hour, for anyone who has it. It doesn't hold
      your name or say when you added the picture or photo, and it stops working at once if you change
      or remove what it shows, if you stop sharing the photo's hike with that person, or if either of
      you blocks the other. A copy already on someone's phone or in their browser may stay there.</li>
  </ul>
  <p>Your email address and your notes are never shown to anyone.</p>

  <h2>Friends, search and invite links</h2>
  <p>Nobody can find you by name unless you switch that on. It starts off, and you can change it in
    Settings. If it's on, a signed-in hiker who searches for your name sees your display name, your picture and how
    many friends you have in common, and can ask to be your friend. You choose whether to accept.
    If you accept, the person who asked is told. Declining is silent. An invite link makes anyone who opens it and agrees your friend at once, so give it only to
    people you know; it stops working after 7 days or when you reset it. You can remove a friend at
    any time, and they aren't told.</p>

  <h2 id="reactions-and-comments">Reactions and comments</h2>
  <p>Your friends can say well done on a hike you've shared and comment on it, and you can on theirs.
    Only you and your friends can read what was said on your hikes, under each person's display name
    and picture, even if a hike is shared with Everyone. They see the day a comment was written, not the time.
    No other member is told that anything was said. If you've commented on a friend's hike, the app
    tells you when someone comments after you, for as long as you can read what is said there. You can edit or delete your own comments,
    and delete any comment on your own hike. If you block someone, what each of you said on the
    other's hikes is removed for good. You can report a comment; the person isn't told who reported it. If a comment is
    reported, we keep a copy of it as it was, even if it's changed or deleted, until we've dealt with
    the report or one of the two accounts is deleted.</p>

  <h2>Blocking and reporting</h2>
  <p>If you block someone, you stop being friends, neither of you can find the other, and you stop
    seeing their reviews, and they aren't told. You can undo a block in Settings. If you report a person, a
    review, a hike, a photo or a comment, we receive what you reported, your reason, your note, your display name and the display
    name of the person you reported. It reaches us by email and in an admin list, so we can act. No
    email addresses are included. The person you report isn't told who reported them. We may hide
    content or an account that breaks the rules, or remove a profile picture that does.</p>

  <h2 id="premium">Premium</h2>
  <p>Premium is a subscription you can choose to buy in the Android app, through Google Play. If you have
    it, or have had it, we keep which plan it is, whether it's running, its dates, whether you've had a
    free week, and Google Play's order number. If you used a closed tester's code, or we gave you Premium,
    we keep that too. We never see your card or bank details.</p>
  <p>Which offline map is your free one, and when you chose it, is kept on your device, and with your
    account if you're signed in, so that it is the same on each device you use. If you pay for Premium, a
    supporter badge is shown beside your name on your profile, in friends lists and beside your comments,
    to the people who can see those. It says nothing else about your subscription, and a switch in
    Settings hides it.</p>
  <ul>
    <li><strong>Google Play</strong> takes the payment and holds your payment details, under Google's own
      privacy policy.</li>
    <li><strong>RevenueCat</strong>, in the United States, confirms your purchases with Google for us and
      acts on our instructions. The app contacts it when you're signed in and open the Premium page while
      Premium is on sale to you, and when you buy or restore a subscription. After that it may contact it
      again for as long as the app stays open, and, if a purchase was left unfinished, each time the app
      starts for up to four days. It receives your account's id, which is a random number; what you bought and when; your
      phone's make, model, language and country; its system version and the app's version; and, like any
      service, your internet address. It never receives your name or email address.
      We use it only to carry out the subscription you ask for, and to make sure that no subscription goes
      on charging after an account is deleted.</li>
  </ul>
  <p>If your email address is confirmed, we write to you about two days before a free week ends, and when you
    delete your account while a subscription is set to renew. When you delete your account, we have a
    subscription that would renew cancelled at Google Play, then have RevenueCat delete what it holds about
    you. If either doesn't work the first time, we try again each day until it does.</p>
  <p>When any account is deleted, even one that never had Premium, our server asks RevenueCat whether it has
    a subscription, so that we can cancel it. We send only the account's id, the random number, and
    RevenueCat's record of that id is then deleted. If you delete your account in the app, and the app had
    contacted RevenueCat since you last started it, the app then replaces your id there with a new random
    one. RevenueCat keeps a record of the new id, with the same details of your phone, but nothing in it
    links it to your account.</p>

  <h2>Where it is kept</h2>
  <p>Account data is stored in Frankfurt, Germany: the server runs on Fly.io and the database is
    with Neon. Both act on our instructions. When we send you a
    link to confirm your email or reset your password, or write to you about your Premium, Resend delivers that email for us and so handles your email address.
    Resend also delivers report emails to us. Those carry display names, but no email addresses. Data there is covered by the European Union's data protection
    law (the GDPR). By creating an account you agree to your data being kept there. Connections are
    encrypted, and the Android app keeps your sign-in in the phone's secure key store.</p>

  <h2>Other services the app contacts</h2>
  <p>These receive a request from your device, which includes your internet address, as any website
    does. None is told who you are.</p>
  <ul>
    <li><strong>GitHub</strong> hosts the website and the satellite download.</li>
    <li><strong>Cloudflare</strong> hosts the maps, at tiles.spoorsny.app.</li>
    <li><strong>MET Norway</strong> supplies the mountain forecast, which our server fetches for you.
      The forecast is asked for a place on the map, such as the middle of the region you are viewing,
      not for your position.</li>
    <li><strong>Esri</strong> supplies satellite imagery, only while that layer is switched on.</li>
    <li><strong>OpenTopoMap</strong> supplies its map tiles, only if that base map is in use.</li>
  </ul>

  <h2>How long we keep it</h2>
  <p>Until you delete your account. Deleting takes effect at once. Copies in the database's backups
    are gone within 30 days. Reports are the exception: they are kept after that, so we can still act
    on them. So are the records of a Premium subscription, without your name or email address, for as
    long as tax law requires.</p>

  <h2>Seeing, correcting and deleting your data</h2>
  <ul>
    <li><strong>See or export:</strong> Settings has "Export my data", which saves your hikes with their
      lines (all of each recording, with where you moved its start or end), routes to follow, notes, comments and the hikes you've said well done on as a file, and "Export photos", which saves your photos and
      your profile picture. For a copy of what the server holds, write to us.</li>
    <li><strong>Correct:</strong> write to us to change your display name or email address.</li>
    <li><strong>Delete:</strong> on the <a href="{base}/account">account page</a>, sign in and choose
      "Delete account". This works on the website as well as in the app. Your account, every
      hike and route to follow saved to it, your profile picture and the places you've ticked are removed. You choose whether your reviews and reports are removed too; if
      you leave them, they stay for other hikers under the name "Former member", with nothing
      linking them to you except what you wrote in them. Hikes and routes to follow on your device are not touched.
      Deleting your account also removes your friendships, requests, blocks and invite links, your
      comments and reactions, and those on your hikes.
      Reports you made about other people are kept, but are no longer linked to you. Reports others
      made about you are kept too. Our admin list no longer shows your name, though report emails we
      had already received still do.</li>
  </ul>

  <h2>Children</h2>
  <p>An account is for people aged 18 or over, or younger with a parent's or guardian's consent.</p>

  <h2>If something goes wrong</h2>
  <p>If your information is accessed by someone who should not have it, we will tell you and the
    Information Regulator as soon as we reasonably can.</p>

  <h2>Complaints</h2>
  <p>Write to us first at <a href="mailto:{MAIL}">{MAIL}</a>. You may also complain to South
    Africa's Information Regulator at
    <a href="https://inforegulator.org.za" rel="noopener">inforegulator.org.za</a>.</p>

  <h2>Changes</h2>
  <p>When this policy changes, the date at the top changes.</p>
  <ul>
    <li>{UPDATED}: This page now says where your choice of free offline map is kept, and who sees a
      supporter badge. Premium isn't on sale yet. There are now <a href="{base}/terms">terms of use</a>.</li>
    <li>1 January 2027: You can now move where a hike starts and ends. The rest of its recording is kept on
      your device, and on your account if you're signed in, and only you can get it.</li>
    <li>31 December 2026: A recording is now kept as part of its hike, and routes to follow are a list of
      their own. Who can see them hasn't changed.</li>
    <li>29 December 2026: "Hide where it starts and ends" is now off for a new hike unless you turn it on. Hikes you already have
      stay as they are. Friends see the whole time a hike took, whether or not its ends are hidden.</li>
    <li>28 December 2026: The website now counts visits, without cookies.</li>
    <li>28 December 2026: We now keep a picture of the map of each hike with a line.</li>
    <li>26 December 2026: A hike you log by hand is shown to the people you share it with, like any other.
      Those logged by hand before this stay yours alone until you choose who sees them.
      This page now says what is kept, and who handles it, if you subscribe to Premium in the
      Android app. Premium isn't on sale yet.</li>
    <li>25 December 2026: Friends can say well done on the hikes you share with them and comment on
      them, and you can on theirs. You have a profile, and can add a picture to it. You are
      told when someone comments after you on a friend's hike, and when a friend request of yours is
      accepted. A link to a photo
      stops working as soon as the person it was made for may no longer see it. "Without an
      account" now lists everything the app and the website ask our servers for; it used to name only
      crash reports, and what is sent has not changed. Our server now reports its own errors, with
      nothing about you in them.</li>
    <li>24 December 2026: Friends can now see the hikes you share with them. The places you've been are
      kept with your account, and only you can see them.</li>
  </ul>
</div>

<style>
  .policy { max-width: 42rem; line-height: 1.55; }
  .policy h2 { margin: 1.75rem 0 0.4rem; font-size: var(--ks-text-lg); }
  .policy p { margin: 0 0 0.75rem; }
  .policy ul { margin: 0 0 0.75rem; padding-left: 1.2rem; display: grid; gap: 0.45rem; }
  .policy a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
</style>
