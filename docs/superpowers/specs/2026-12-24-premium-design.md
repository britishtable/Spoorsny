# Premium: subscriptions and the offline-region limit

Step 4 of the launch plan (`2026-12-21-launch-design.md`). Date: 2026-12-24. Status: **draft, for
the owner to approve.** Nothing is built from this document until then. Lines marked *(my call)*
are the designer's, for the owner to check. The real decisions that are the owner's are gathered
under "Open, for the owner" at the end, each with a recommendation.

Facts about Google Play, RevenueCat, Paystack, PayFast and VAT were read on the web on 2026-12-24
and are listed under "Sources". What could not be confirmed is listed under "Not verified".

## Intent

Spoorsny should earn money from people who want more of it, without ever making anyone less safe
for not paying. A hiker pays once through Google Play, premium follows their account to any phone,
and nothing on a mountain depends on a payment check succeeding.

## Where things stand

- **Accounts** are live: `app_user` (V3), 15-minute access tokens and 60-day refresh tokens
  (`TokenService`), `GET /api/v1/me`, deletion, friends (V9). There is no notion of a paid account
  anywhere in the server or the app.
- **Offline regions** are built (`app/src/lib/map/region-packs.ts`, `DownloadedMaps.svelte`,
  `RegionPackRow.svelte`, `FirstRun.svelte`, `ReadyCheck.svelte`). Any region downloads with no
  account and no limit. The 2026-12-17 design says in so many words "No payment gate".
- **Region pairs** exist in the data: `group` on a region and `groupOf()` in
  `app/src/lib/map/region.ts`; the two Drakensberg halves share the group `drakensberg`.
- **The map files are public.** They sit on R2 at tiles.spoorsny.app, and the free online map
  reads the same files a download does.
- **Photos** are built on the `photos` branch, not yet on `main`: a per-hike limit and a 500 MB
  per-account cap, both server settings, checked when the server signs an upload.
- **Watch lists and push alerts are not designed or built.** The Android project has no
  `google-services.json`, so the phone cannot receive push yet.
- **Terms of use do not exist.** The privacy policy (`/privacy`) does.
- The app is on Capacitor 8.6. Sign-in is by email and password; Google sign-in is still unchecked.

## Decided by the owner (not reopened here)

From the launch design, 2026-12-21 and 2026-12-22:

- One offline region free; every other offline region is premium, updates included. The online map
  is free.
- Some region pairs count as one for the free region (the Drakensberg, north and south).
- The route planner is free. Closure and fire notices are free, as safety; only watch lists and
  push alerts are premium. Turn-back time, finish time and plain-words conditions are free.
- Photos on a hike: 20 free, 100 premium.
- A supporter badge: a quiet thank-you, with no advantage.
- A 7-day trial, with a reminder before the first charge. Monthly (about R49) and yearly (about
  R399). A lower yearly rate for closed testers (about R299), kept for as long as they subscribe.
- Lifetime is undecided until after the closed test.
- No family plans, trip passes, club plans or gifts.
- Premium belongs to the account, and the server keeps the record.
- The publisher is Student Trove. Launch is the web and Android; the iPhone follows.

## Goals

1. A signed-in hiker can start a trial, subscribe, cancel and come back, in the Android app, with
   Google Play taking the money.
2. Premium follows the account: sign in on a new phone and it is there, with no store step.
3. The server knows, within a minute or two, when a subscription starts, renews, is cancelled, is
   refunded or fails to renew.
4. The offline-region limit, the photo limit and the supporter badge work as decided. Watch lists
   and push alerts have a rule ready for when they are built.
5. Every payment path in the quality bar can be tested end to end before real money is involved,
   and once with real money before launch.

## Non-goals

- Building the premium features themselves (watch lists, push, the trip planner, weather along the
  route, cues, PDF maps, stats, 3D). Each has its own design. This document gives them one question
  to ask ("is this account premium?") and one page to send people to.
- Selling on the website at launch (see "Does the website sell?"; the owner may overrule).
- The iPhone, lifetime, family plans, trip passes, gifts, promo codes for the public.
- Hiding the map files behind sign-in.

## Anti-goals: this fails, however well it works, if

- a hiker with no signal loses a map that was working, because a check could not be made;
- anything safety-related sits behind the paywall or behind an upgrade prompt: the emergency
  sheet, closures and fire notices, the forecast and conditions, turn-back time, recording,
  position, reports, and the one free offline map;
- someone is charged without having seen the price, the renewal and how to cancel, or is charged
  after deleting their account without having been told;
- the app nags: a pop-up at start-up, a countdown, a prompt in hiking mode;
- a lapse deletes anything: maps, photos, a watch list.

## How purchases work on Android

### What Google requires and charges

- An app on Google Play that sells a subscription for use in the app must use Google Play's
  billing system, and may not lead people to another way to pay: no links, buttons or wording in
  the app or its store listing (Payments policy, sections 2 and 4). Outside the app the developer
  may say what they like, by email or on the website. An app may let someone sign in and use
  something bought elsewhere.
- **The fee today** in South Africa is 15% on subscriptions.
- **The fee is changing in a week.** Google is splitting its charge into a service fee (10% on
  subscriptions) and a billing fee for using Play's own billing (5% in the United States, the
  United Kingdom and the EEA, where this began on 2026-06-30). Google's timetable lists South
  Africa for **2026-12-31**. The billing fee for South Africa is "forthcoming". If it is also 5%,
  the total stays 15%.
- From that date the same programme lets an enrolled app offer another billing system beside
  Play's, or link to its own website. The 10% service fee is charged either way; only the billing
  fee falls away. Paying Paystack about 3 to 5% instead of Google's billing fee would save little
  or nothing.
- **VAT.** For buyers in South Africa, Google works out, charges and pays over the 15% VAT on
  purchases through Play's billing; prices shown to buyers include it. For a developer in South
  Africa, VAT also applies to Google's fee. So Student Trove receives roughly this
  *(my arithmetic, for the tax adviser to confirm)*:

  | Price | Less VAT | Less Google's 15% | Reaches Student Trove |
  |---|---|---|---|
  | R49 a month | R42.61 | R6.39 | about R36 |
  | R399 a year | R346.96 | R52.04 | about R295 |
  | R299 a year (testers) | R260.00 | R39.00 | about R221 |

  VAT on Google's fee (about R1 on the monthly, R8 on the yearly) comes off as well unless
  Student Trove is registered for VAT and claims it back.
- South Africa is supported for developer and merchant registration, paid out in rand.

### Approaches considered

- **A. RevenueCat between the app and Google Play** (recommended). RevenueCat's Capacitor plugin
  (`@revenuecat/purchases-capacitor`, version 15.5, needs Capacitor 8 or newer, which the app has)
  shows Google's purchase sheet. RevenueCat checks every purchase with Google, follows renewals,
  cancellations, refunds and payment failures, and tells our server through a webhook. It is free
  until the app takes $2,500 in a month before Google's cut, then 1%.
  - For: the hard part of subscriptions is the odd cases (a card that fails, a refund, a switch
    from monthly to yearly, one Google account and two Spoorsny accounts), and those are already
    solved and tested there. The iPhone later is the same plugin and the same webhook. Its
    dashboard shows trial starts and conversions, which is what the closed test is meant to measure.
  - Against: one more company in the middle and in the privacy policy; it receives the account's
    id and purchase history. If it is down, a new purchase unlocks late. 1% later on.
- **B. Google Play Billing directly.** A billing plugin (or a small Kotlin plugin of our own, as
  the recorder is), and the server talking to Google itself: the Play Developer API to check a
  purchase, and Google's real-time notifications through Pub/Sub.
  - For: no third party, no fee, nothing sent anywhere but Google.
  - Against: two to three weeks more work, all of it in the cases that are hardest to test, and
    all of it done again for Apple. The cost of getting it wrong is someone charged and not
    unlocked, or unlocked and not charged.
- **C. A direct plugin with no server check.** The app asks Google and believes itself. Rejected:
  premium belongs to the account, and the website and a second phone could not know.

**Recommendation: A**, built so that RevenueCat can be replaced. The app never asks RevenueCat
whether the account is premium; it asks our server. RevenueCat is the cashier, and our server is
the record. Swapping to B later would change one server class and the purchase screen's plumbing.

### Products in Google Play

One subscription, `premium`, with three base plans *(my call on names)*:

| Base plan | Price | Who sees it |
|---|---|---|
| `monthly` | R49 a month | Everyone |
| `yearly` | R399 a year | Everyone |
| `yearly-tester` | R299 a year | Accounts marked as closed testers |

- Each base plan carries one offer: **7 days free**, eligibility "new customer acquisition", which
  Google enforces per Google account (never had this subscription).
- **Grace period on**, at Google's default. While a payment is being retried the hiker keeps
  premium. **Account hold on**, at Google's default (60 days less the grace period): premium is
  off, and fixing the card brings it back with no new purchase.
- Pause is off. Resubscribe is on.
- Switching monthly to yearly is offered from the Premium page; Google's sheet handles the money.
  *(my call: the switch takes effect at once, with Google crediting the unused time)*

## Does the website sell?

**Recommendation: not at launch.** The website shows what premium is, what it costs, and whether
the signed-in account has it, and sends people to the Android app to subscribe.

- What premium buys at launch lives on the phone: offline regions, and later alerts. The website
  is online only.
- One way to pay means one set of payment tests for the quality bar, one refund policy and one
  place to cancel.
- The app could not mention a web price anyway, and under Google's new programme a link out would
  still pay Google 10%.
- VAT on Play sales is Google's job. VAT on web sales would be Student Trove's.

**When it is added** (proposed: with the iPhone, or sooner if testers ask):
**Paystack** over PayFast *(my call)*.

| | Paystack | PayFast |
|---|---|---|
| Local card | 2.9% + R1 | 3.2% + R2 |
| Instant EFT | 2% | 2%, at least R2 |
| Payout | not stated on the page read | R8.70 each |
| On R49 | R2.42 | R3.57 |
| On R399 | R12.57 | R14.77 |

Fees exclude VAT. Both do recurring card payments and both pay out to a South African business in
rand. A web sale at R399 would bring in about R386 against about R295 through Play (if Student
Trove is below the VAT threshold and so charges none). That is the case for adding it later; it is
not enough to carry a second payment system through the closed test.

The server design below allows for it: a subscription has a `source`, and premium is whichever
source says yes.

## The server

### Where the entitlement lives

Three new tables *(names are the builder's; migration numbers are the next free ones at build
time, after whatever `security-fixes` and `photos` take)*:

- **`subscription`**: one row per subscription a person holds. `user_id`, `source`
  (`PLAY` now; `APP_STORE`, `WEB` later), `plan` (`monthly`, `yearly`, `yearly-tester`), `state`,
  `period_end`, `will_renew`, `trial` (true while in the free week), `environment`
  (`PRODUCTION` or `SANDBOX`), a reference to the store's record, `started_at`, `updated_at`.
- **`premium_grant`**: premium given without payment. `user_id`, `reason` (`TESTER`, `SUPPORT`,
  `OWNER`), `ends_at` (may be empty), who gave it, when. Used for the closed test, for putting
  something right for a customer, and for the owner's own account.
- **`billing_event`**: every webhook received, with its id (unique, so a repeat is ignored), its
  type, the account and the time. Kept for support and for the accounts.

And on `app_user`: `founding_tester` (boolean), `free_region_group` and `free_region_chosen_at`
(see the offline limit), `show_supporter_badge` (boolean, default true).

**The states**, and whether each gives premium:

| State | Meaning | Premium |
|---|---|---|
| `TRIAL` | In the free week | Yes |
| `ACTIVE` | Paid and renewing | Yes |
| `CANCELLED` | Will not renew; paid time remains | Yes, until `period_end` |
| `GRACE` | Renewal payment failing; Google is retrying | Yes |
| `ON_HOLD` | Payment failed past the grace period | No |
| `EXPIRED` | Ended | No |
| `REVOKED` | Refunded or charged back | No, at once |

**One rule, in one place:** an account is premium when it has a subscription in a "yes" state
whose environment counts (below), or a grant that has not ended. A `PremiumService` answers that
for every other part of the server. It reads the database each time; the answer is not put in the
access token, so a refund takes effect at once and not 15 minutes later. *(my call)*

### How a purchase is verified

1. The app must be signed in to buy. It gives RevenueCat the account's id (the UUID, nothing else)
   as the customer's identity before showing prices.
2. The hiker buys. Google takes the payment; RevenueCat checks the purchase with Google and
   acknowledges it. (Google refunds any purchase not acknowledged within three days.)
3. The app calls `POST /api/v1/me/premium/refresh`. The server asks RevenueCat's API for that
   account's subscriptions, with a secret key only the server holds, writes the `subscription`
   row and answers with the new state. The page shows "You have Premium" from that answer.
4. Separately, RevenueCat calls `POST /api/v1/billing/revenuecat` for every change. The server
   checks the shared secret in the `Authorization` header, records the event id, then **asks
   RevenueCat for the account's current state** and writes that. The webhook is a nudge, never the
   truth, so events arriving late, twice or out of order cannot leave a wrong state.
5. A daily job re-asks for every subscription whose `period_end` passed more than a day ago and
   has not changed since. RevenueCat retries a failed webhook five times over about 80 minutes;
   this covers a longer outage of ours.

The app never tells the server "I am premium". Nothing the phone sends is believed.

**Test purchases.** Purchases by Google's licence testers arrive marked `SANDBOX`. The live server
counts a `SANDBOX` subscription only for an account with the `ADMIN` role or a `TESTER` grant, so
a test card can never unlock a stranger's account. *(my call)*

### What the app asks

`GET /api/v1/me/premium` (signed in) answers:

- `premium` (boolean), `until` (when it ends if nothing changes; empty for an open grant),
- `state`, `plan`, `source`, `willRenew`, `trial`,
- `foundingTester`, `trialAvailable` (false once this account has had one),
- `freeRegionGroup`, `freeRegionChangeFrom` (when the free map may next be changed),
- `limits`: `photosPerHike`, `photoBytes`.

The app fetches it at start-up, on sign-in, on coming back to the foreground, after a purchase,
and when the Premium page opens, and keeps the last answer with the time it was given.

### Renewal, cancellation, refund, payment failure

- **Renewal:** RevenueCat's webhook; `period_end` moves on. Nobody sees anything.
- **Cancellation:** done in Google Play (the app links there). State becomes `CANCELLED`; premium
  stays until `period_end`; the Premium page says "Ends on 14 March. You can turn renewal back on
  in Google Play." Then `EXPIRED`.
- **Refund or chargeback:** `REVOKED`; premium ends at once.
- **Payment failure:** `GRACE` (premium stays, and the Premium page says "Google could not take
  your payment. Fix it in Google Play to keep Premium."), then `ON_HOLD` (premium off, same
  message), then recovery or `EXPIRED`.
- **A trial that is cancelled** keeps premium until the week ends, then `EXPIRED`. No charge.
- **Price changes** are made in Play Console; Google notifies subscribers. Existing subscribers
  can be left on their old price.

### A new phone, and the wrong account

- **A new phone:** sign in. `GET /me/premium` says yes. Nothing else is needed, and no store is
  involved. This is the whole of "restore" for nearly everyone.
- **"Restore purchases"** on the Premium page is for the rare case where Google has a
  subscription and our server does not know (a purchase finished while the server was down). It
  asks RevenueCat to re-read the phone's Google account and then calls `refresh`.
- **One Google account, two Spoorsny accounts:** a subscription stays with the Spoorsny account
  that bought it *(my call: RevenueCat's restore behaviour set to keep with the original
  account)*. Restoring from another Spoorsny account says "This Google account's subscription
  belongs to another Spoorsny account. Sign in to that one, or write to us." An admin can move
  one by hand. If the first account has been deleted, the subscription moves to the new one.
- **Signing out** on a phone leaves premium with the account. The phone goes back to free.

### Deleting an account that has a subscription

Google does not cancel a subscription because our account is gone. So the delete step, when the
account has a renewing subscription, says: "Your subscription is billed by Google Play and
deleting your account does not cancel it. Cancel it first." with a button to Google Play's
subscription page. Deleting is still allowed (it is a right), and the confirmation email repeats
the warning. *(my call; the builder checks whether the server can cancel it for them through
RevenueCat or Google, and does so if it can)*

The `subscription` and `billing_event` rows of a deleted account are kept, tied to the marker row
and no name, for as long as tax records must be kept.

### What the app does with no signal

A hiker on a mountain with no signal must never lose a map because a check failed. The rules, in
the app:

1. **A fresh answer from the server always wins.** Only a fresh answer can take premium away.
2. **No answer** (no signal, the server is down, an error, a session that has ended by itself):
   the app keeps the last answer it had.
   - If that answer was premium and renewing, premium continues for up to **30 days** past
     `until`, so a renewal that happened while the phone was out of reach costs the hiker nothing.
   - If it was premium and not renewing, premium continues to `until`.
3. **Downloaded maps are never touched without a fresh answer**, whatever rule 2 says. A map that
   was working keeps working until the app has heard "not premium" from the server itself.
4. **Never during a hike.** While a recording is running, nothing about the maps changes, fresh
   answer or not. Any change waits until the hike is saved.
5. **Nothing is ever deleted.** A map that premium no longer covers is paused, not removed (below).
6. The limit is applied **when a download starts**, and a download needs a connection anyway, so
   the one moment the app must ask is a moment it can.

## How each lever is enforced

| Lever | Enforced | How |
|---|---|---|
| Offline regions beyond the free one | **In the app only** | The Download button; see below |
| Photos on a hike, 20 or 100 | **On the server** | When signing the upload |
| Photo storage per account | **On the server** | The existing cap, two sizes |
| Watch lists | **On the server** (when built) | The endpoints answer 403 to free accounts |
| Push alerts | **On the server** (when built) | The sender skips free accounts |
| Supporter badge | **On the server** | A field worked out from the entitlement |
| Later premium features that run on the phone | In the app | The cached answer, rules 1 to 2 above |

### The offline-region limit

**Why only in the app.** The map files are public, and they have to be: the free online map reads
them, and the phone's own copy is those same files. Putting them behind sign-in would break the
free map and the caching in front of R2. Someone determined could fetch them by hand. They are
built from open data, and what premium sells is the convenience, so that is accepted. *(my call)*

**Counting.** The allowance is one **group** (`groupOf()`): a region with no group is its own.
The two Drakensberg halves are one choice, as the four-new-regions design sets out: downloading
either offers the other with both sizes and the total, each half can still be downloaded, updated
and deleted alone, and the list shows the pair under one heading.

**The free map.**

- The first region a phone downloads becomes its free map. No account is needed and no question
  is asked: first run stays exactly as it is.
- Signed out, the choice is kept on the phone. Signed in, it is kept on the account
  (`free_region_group`) and so is the same on every phone. On first sign-in the phone's choice
  becomes the account's, unless the account already has one, which then wins.
- The free map's updates are free.
- **Changing it:** allowed once every 30 days *(my recommendation; see Open)*. Without a limit,
  "one free region" becomes "every region, one at a time", and most hikers only ever need one at a
  time. Changing asks first: "Make the Cederberg your free offline map? The Cape Town map will be
  paused on this phone. You can change again after 23 January." The server holds the date for
  signed-in accounts; signed out, the phone does.
- The Hex River satellite pack follows its region: usable offline when the Hex River is the free
  map or the account is premium. *(my call, until satellite imagery has its own design)*

**A second region, without premium.** The row's button reads "Download 46 MB" as now. Tapping it
opens a sheet in place of the download (see "The paywall and upgrade moments"). Nothing else in
Downloaded maps changes: sizes, the total, Delete and Update on the free map all work.

**With premium.** No limit. Every row downloads, updates and deletes as today.

**When premium lapses.** The free map keeps working. For the others:

- **For 7 days after premium ends they work as before.** A line on Downloaded maps says "Premium
  ended on 14 March. These maps stay on this phone until 21 March."
- **After that they are paused**: the files stay on the phone, the row says "Paused · on this
  phone, 46 MB" with Delete, and the map of that region comes from the site when there is signal,
  as for any region not downloaded. With no signal the existing notice shows ("No signal, and
  this region's map is not on this phone"), with one more line: "It is paused because Premium
  ended."
- Pausing follows the offline rules: only after a fresh "not premium" from the server, and never
  while a hike is being recorded. A phone that cannot reach the server pauses nothing.
- **Subscribing again** un-pauses every map at once, with nothing to download again. Paused maps
  that have since been rebuilt show "Update available".
- If the hiker had no free map chosen (they subscribed before downloading anything), the app asks
  once which map to keep, offering the one the map was last on.
- During `GRACE` nothing changes. During `ON_HOLD` the 7 days run from the day the hold began.

In code, pausing is "do not register this region's files": `checkRegionPack` skips `serve()` for a
paused region and reports a new status. Nothing in the download, swap or tidy-up logic changes.

**Before a hike.** `ReadyCheck` offers to download the region's map before Start hike. When that
download is not allowed it says, in one plain line, "This region's map is not on this phone.
Offline maps beyond your free one are part of Premium." with "See Premium" as a text link.
**Start hike is never blocked.** *(my call)*

### Photos

- The server already checks a per-hike limit when it signs an upload. That limit becomes 20 for a
  free account and 100 for a premium one, read from `PremiumService`.
- The per-account cap stays, as the launch design's "same fair limit applies to every plan":
  500 MB free (about 1,250 photos), 5 GB premium *(my call; both server settings)*.
- At the limit the app says "20 photos on this hike. Premium allows 100." with "See Premium". The
  photos already chosen stay in the queue; nothing is thrown away.
- **On lapse nothing is removed.** A hike with 60 photos keeps all 60, for its owner and for
  friends. No more can be added to that hike while it is over 20.
- Photos on a place visit count the same way, per visit.

### Watch lists and push alerts

Neither is built. When their design is written it follows these rules:

- Saving a route to a watch list, and reading the list, are server endpoints that answer 403 with
  the problem type `premium-required` to a free account. The app shows the upgrade sheet on that
  answer, and does not rely on its own idea of the account.
- The job that sends alerts checks `PremiumService` for each recipient as it sends.
- **On lapse the list is kept and goes quiet.** It shows, read-only, with "Alerts are paused";
  subscribing again brings them back.
- Closure and fire notices on a route are never part of this: they show to everyone, signed in or
  not.
- Push needs a Firebase project and `google-services.json`, which belong to that design.

### The supporter badge

- A small mark beside the name on the profile, in the friends list and beside comments. The server
  adds `supporter: true` to those answers for an account with a paid subscription and
  `show_supporter_badge` on. Grants do not earn it. *(my call)*
- A switch in Settings hides it. It disappears when premium ends. It does nothing else: no
  ranking, no priority, no extra reach.

## The trial

- **7 days free** on every plan, once per Google account (Google's rule) and once per Spoorsny
  account (ours: `trialAvailable` hides the "7 days free" wording for an account that has had one,
  so nobody is promised what Google will refuse).
- Google asks for a payment method up front and charges on day 7 unless cancelled.
- **The reminder before the first charge**, three ways:
  1. Google's own email. Google said in 2020 that it emails before a trial ends; its timing today
     was not confirmed, so we do not rely on it.
  2. **Our email on day 5**, through the existing `Mailer`: "Your free week ends on Friday 14
     March. You'll be charged R399 then, and each year after. To stop, cancel in Google Play",
     with the link. Sent only to an account with an address.
  3. A line on the Premium page throughout the trial, and a notice in the app on day 5.
- A trial gives everything premium gives. Cancelling during it keeps premium to the end of the
  week.

## Closed testers

- **During the test, testers have premium free**, by a `TESTER` grant with an end date set near
  the end of the test *(my recommendation; see Open)*. The test is there to find bugs in the
  premium features, and people who have not paid do not report on what they cannot open.
- **How a tester is marked:** the owner makes a tester code in the admin page (a short code, a
  cap on how many accounts may use it, an expiry). It goes out with the Play closed-test
  invitation as `spoorsny.app/t/<code>`. Opening it signed in sets `founding_tester` and adds the
  grant. One code per club, so the owner can see where testers came from.
- **The tester rate:** an account with `founding_tester` sees `yearly-tester` at R299 in place of
  the R399 yearly, and the ordinary monthly. When the grant ends, the Premium page says "Thank you
  for testing. Your price is R299 a year for as long as you stay subscribed."
- **Kept for as long as they subscribe:** the plan renews at R299 until they cancel. If it
  expires, the tester plan is offered again for 60 days, then no more. A tester who never
  subscribes keeps the offer until 30 days after the public launch. *(my call on both periods)*
- A raised public price later does not touch them: it is a different base plan.
- The few testers who run the payment tests (the owner, and one or two others) are also Google
  **licence testers**, so they can use Google's test cards and fast renewals. Everyone else in the
  closed test who subscribes pays real money: Google charges purchases on a test track unless the
  buyer is a licence tester. That is wanted. "Testers say they would pay" is best answered by the
  number who do.

*Considered and not chosen:* launching the yearly plan at R299 and raising it to R399 afterwards.
Google would leave existing subscribers on the old price, but only those who subscribed before
the change, and the public price would have been R299 for a while.

## The paywall and upgrade moments

No hard sell. The rule for every prompt: it appears only because the hiker tapped something that
premium does, it says in one sentence what that is, and "Not now" closes it with nothing lost.

### The Premium page

Reached from Settings ("Spoorsny Premium"), from the Account page, and from any upgrade sheet. On
the website it is `/premium`.

- **Top:** one sentence. "Premium keeps every region on your phone, and pays for the maps and
  guides to keep growing."
- **What you get:** a short list of what exists in this version, and only that. At launch: every
  offline region with updates; 100 photos on a hike; the supporter badge. Each later feature joins
  the list when it ships, never before.
- **What stays free:** a second list, as prominent as the first. The online map, one offline
  region, every written guide, recording, the route planner, closures and fire notices, the
  forecast and conditions, turn-back time, friends, reviews, search, exporting your data.
- **The plans:** two rows, yearly first. "R399 a year" with "R33.25 a month" under it, and "R49 a
  month". A tester sees R299 with "Closed tester price" beside it.
- **The terms, on the page, not behind a tap** (Google's subscriptions policy requires it): "7
  days free, then R399 a year until you cancel. Renews each year. Cancel any time in Google Play.
  We'll remind you two days before the first charge."
- **One button:** "Start 7 days free", or "Subscribe" where no trial is available. It opens
  Google's own purchase sheet.
- **Below:** "Restore purchases", "Terms", "Privacy".
- **Signed out:** the button reads "Sign in to subscribe", with "Premium belongs to your account,
  so it follows you to a new phone."
- **Already premium:** the page shows the plan, the next charge or end date, "Manage in Google
  Play", "Switch to yearly", and the badge switch.
- **Prices come from Google** at the time, so the page always shows what the sheet will charge.
  With no signal the page shows the lists and "Connect to see prices".

### On the website

The same page without a buy button: "Subscriptions are sold in the Spoorsny app for Android", with
the Play Store link. Signed in, the Account page shows the plan and end date and links to Google
Play's subscription page to manage it.

### The upgrade moments

1. **A second offline region.** A sheet: "Your free offline map is Cape Town. Premium keeps every
   region on your phone." Buttons: "See Premium"; "Make the Cederberg my free map" (or, when it
   cannot yet be changed, "You can change your free map after 23 January"); "Not now".
2. **Before a hike**, in `ReadyCheck`: the one line described above.
3. **The 21st photo on a hike:** the one line described above.
4. **Watch this route** (when built): a sheet of the same shape.
5. **Premium ended:** one notice, once, the next time the app opens with signal: what has changed
   and by when, and "See Premium". Then only the line on Downloaded maps.
6. **A payment problem:** a line on the Premium page and one notice. No more.

### Where nothing about premium ever appears

Start-up; first run; hiking mode, in all of it; the emergency sheet; the closure and fire notices;
the forecast and conditions; the turn-back and finish times; the no-signal notice over the map
(beyond the one explanatory line); search results. There are no timers, no "limited offer", no
badges on the tab bar, and no second prompt for something already declined in the same session.

## Privacy, terms, and what Google Play requires

### Privacy policy

Added before the purchase screen ships:

- **What is kept about a subscription:** the plan, its state and dates, and Google's reference to
  the purchase. No card or bank details ever reach Spoorsny.
- **Who else handles it:** Google Play (takes the payment and holds the payment details) and
  RevenueCat (a company in the United States that confirms purchases with Google for us; it
  receives the account's id, which is a random number, the purchase records, and the phone's
  country, system and app version; never the name or email address). Named as an operator, with
  the transfer outside South Africa stated.
- **How long:** subscription and payment-event records are kept after an account is deleted,
  without the name or email, for as long as tax law requires.
- **The free-map choice** and the tester mark, as account data.
- The data export gains the subscription records.

### Terms of use

These do not exist and are needed before anyone can pay. They carry the content licence left open
on 2026-12-19, and for premium: the price and that it renews; the trial and its first charge; how
to cancel (in Google Play) and that paid time already bought runs to its end; refunds (through
Google Play, and by writing to us); what happens when premium ends (extra maps pause after 7 days,
nothing is deleted); the fair-use limit on photo storage; that prices may change with notice; the
closed-tester price and its conditions; and that the maps and guides are an aid, not a guarantee
of safety. A careful draft, to be read by a lawyer before launch, with the Consumer Protection Act
and the cooling-off rules for online sales in mind.

### Google Play

- **Subscription disclosure** on the purchase screen: the price, the billing period, that it
  renews, what the trial is and how it becomes paid, and how to cancel, all visible without a
  further tap. Covered by the Premium page above.
- **An easy way to cancel, in the app:** "Manage in Google Play" on the Premium and Account pages.
- **Account deletion** in the app and from a web link: both exist (the Account page). The delete
  step gains the subscription warning.
- **The store listing** says which features need a subscription and that the app is usable
  without one.
- **The Data safety form** gains purchase history.
- **Set-up, done by the owner:** a payments (merchant) profile for Student Trove with its bank
  account and tax details; the subscription and its base plans and offers; the grace and hold
  settings; licence testers; a service account and real-time notifications connected to
  RevenueCat.

## Meeting the quality bar

"Payments are tested end to end, including cancellation and restoring a purchase on a new phone."

**Automated, in CI**

- Server: `PremiumService` against every state; the webhook with recorded payloads (repeats, out
  of order, a wrong secret, a sandbox event for an ordinary account); the daily job; the photo
  limit by plan; `OpenApiSnapshotTest` and the regenerated client.
- App: the offline rules (each of the six, with a fake clock), the group count, the free-map
  change, pausing and un-pausing, as unit tests.
- A Playwright test tagged `@core`: the Premium page states the price, renewal and cancellation,
  and a second region opens the upgrade sheet, with the purchase bridge faked.

**By hand, with Google's licence testers.** Test subscriptions run fast: a month is 5 minutes, a
year 30 minutes, a trial 3 minutes, the grace period 5 minutes, account hold 10 minutes, and a
test subscription ends after six renewals. Google's Play Billing Lab app can force a renewal, a
grace period or a hold. A written checklist, each line run on a real phone against the live server
and signed off with the date:

1. Start a trial; premium appears within seconds; the day-5 email arrives (timing shortened).
2. The trial becomes paid; it renews; the server's row follows each time.
3. Cancel in Google Play; premium stays to the end, then ends; the extra maps stay 7 days (clock
   shortened in a test build), then pause; the free map works throughout.
4. Subscribe again; the paused maps come back with no download.
5. Turn renewal back on before the end.
6. A declining test card: grace (premium stays), hold (premium off), fix the card (premium back).
7. Refund from Play Console: premium ends within minutes.
8. **A new phone:** sign in on a second phone that has never seen the app; premium is there.
9. Restore purchases after a purchase made with the server unreachable.
10. The same Google account with a second Spoorsny account: refused, with the right message.
11. Flight mode with premium, across a renewal: maps work, nothing pauses, and the state corrects
    itself on reconnecting.
12. A hike being recorded while premium ends: nothing changes until it is saved.
13. The app killed in the middle of a purchase; the purchase completes or is refunded, never half.
14. The webhook endpoint switched off for two hours; the daily job puts things right.
15. Monthly to yearly.
16. Delete an account with a live subscription: the warning shows, and the email arrives.
17. The 21st photo; the 101st photo.

**Once with real money**, on the closed track, with an account that is not a licence tester: the
owner subscribes with a real card, sees the charge, cancels, and asks for a refund. At least one
tester does the same on a different make of phone. Google itself advises a real-money check before
launch, since licence testers behave slightly differently.

## Build plans, in order

Before any of it, the owner's set-up: the Play payments profile, the tax adviser's read, a
RevenueCat account, the products in Play Console.

1. **The entitlement on the server.** The three tables, `PremiumService`, `GET /me/premium`,
   grants and tester codes with their admin page, the webhook, the fetch from RevenueCat, the
   daily job. Ships dark: nobody is premium, nothing changes for anyone.
2. **Buying in the app.** The RevenueCat plugin, the Premium page, purchase, restore, "Manage in
   Google Play", the trial reminder, the website's `/premium` and Account lines, the deletion
   warning. Behind a server switch, on for testers only.
3. **The offline-region limit.** The free map, groups, the upgrade sheet, the change rule, the
   lapse and pause rules, `ReadyCheck`. The offline rules land here.
4. **Photos by plan and the supporter badge.** After `photos` is on `main`.
5. **Terms of use, the privacy policy, the store listing and Data safety form, and the payment
   checklist run in full.** The switch from plan 2 is turned on for everyone only after this.
6. **Watch lists and push**, under their own design, using the rules here.

Later, each its own design: selling on the website; the iPhone; lifetime.

Plans 1 and 4 touch only the server and can run beside plans 2 and 3.

## Risks

- **Google's fees are changing on 2026-12-31** and South Africa's billing fee is not yet
  published. The arithmetic above assumes the total stays 15%. Check before fixing prices.
- **RevenueCat as a dependency.** If it is down, a purchase unlocks late; existing subscribers are
  unaffected, because the app asks our server. If its terms change, approach B replaces it behind
  the same tables.
- **The offline limit is only in the app.** A modified app or a hand-fetched file gets round it.
  Accepted, as explained.
- **Subscribe for a month, download everything, cancel.** The 7-day pause closes most of this.
  What remains is someone who then never lets the app reach the server, which also costs them
  everything else the app does online.
- **A wrong "not premium" from our own server** (a bug, a bad migration) would pause maps for
  paying hikers. The 7 days, the never-during-a-hike rule and nothing being deleted keep that
  recoverable; the automated tests on `PremiumService` are the first defence.
- **A second system of record.** RevenueCat and our tables can disagree. The webhook-then-fetch
  pattern and the daily job exist to make ours follow theirs, never the reverse.
- **Reinstalling resets a signed-out phone's free-map choice.** Accepted: it is a nuisance to do,
  and signing in ends it.
- **Tax.** Whether Student Trove must register for VAT, how Google's payouts and its VAT on the
  fee are booked, and what a web sale would add, are the tax adviser's questions, already on the
  owner's list.

## Left to the builder

Table, column and endpoint names; the wire shape of `GET /me/premium`; how the cached answer is
stored on the phone; the exact wording of every sheet and line, within what is written here; how
the upgrade sheet is shared between its callers; whether the plugin is wrapped behind a small
interface (it should be, so the website's build never loads it); the tester code's format; how
test builds shorten the 7 and 30 days.

## Open, for the owner

1. **RevenueCat, or Google Play Billing directly?**
   Recommended: **RevenueCat.** Less to build and far less to get wrong, the iPhone comes nearly
   free later, and it costs nothing until $2,500 a month. The price is one more company handling
   an account id and purchase records. Choose direct if keeping every third party out matters
   more than two to three weeks.
2. **Does the website sell subscriptions at launch?**
   Recommended: **no.** Android only at launch; add Paystack on the website with the iPhone, or
   sooner if the closed test shows people asking.
3. **What happens to extra maps when premium ends?**
   Recommended: **they keep working for 7 days, then pause on the phone** (never deleted, never
   paused without the server saying so, never during a hike). The alternative is that they work
   for ever but stop updating, which is kinder and simpler and lets R49 buy every map for good.
4. **May a free hiker change their free map?**
   Recommended: **yes, once every 30 days.** The alternatives are any time (then free means every
   region, one at a time) or never (too harsh on someone who moves or picked wrongly).
5. **Do closed testers pay during the test?**
   Recommended: **no: free premium for the test, then R299 a year offered when it ends.** Those
   who take it are the answer to "would they pay".
6. **Prices.** Recommended: **keep R49, R399 and R299 for the closed test** and decide after it.
   Check Google's South African billing fee when it is published.
7. **The photo storage cap by plan.** Recommended: **500 MB free, 5 GB premium**, as settings that
   can move.
8. **Does a grant (a tester, a favour) show the supporter badge?**
   Recommended: **no; only a paid subscription.** Testers could instead get their own mark later.
9. **Who reads the terms of use?** Recommended: **a lawyer, before the purchase screen is on for
   everyone**, alongside the tax adviser's read already on the list.

Lifetime stays undecided until after the closed test, as agreed.

## Sources (read 2026-12-24)

- Google Play Console Help, "Changes to Google Play's service fees" (rollout table: EEA, UK, US
  2026-06-30; AU, JP 2026-09-30; KR, TR, ZA 2026-12-31; rest of world 2027-09-30; 10% on
  subscriptions plus a billing fee; billing fee for other regions "forthcoming"):
  https://support.google.com/googleplay/android-developer/answer/16954621
- Android Developers Blog, 2026-06-24, on the service fee and billing fee split and expanded
  billing choice: https://android-developers.googleblog.com/2026/06/play-expanded-billing.html
- Google Play Console Help, "Service fees" (15% on subscriptions where the new structure has not
  launched): https://support.google.com/googleplay/android-developer/answer/112622
- Google Play Console Help, "Tax rates and value-added tax (VAT)", South Africa:
  https://support.google.com/googleplay/android-developer/answer/138000
- Google Play Console Help, "Payments" policy:
  https://support.google.com/googleplay/android-developer/answer/9858738
- Google Play Console Help, "Understanding Google Play's Payments policy" (outside the app,
  developers may tell users about other ways to buy; signing in to use something bought elsewhere):
  https://support.google.com/googleplay/android-developer/answer/10281818
- Google Play Console Help, "Subscriptions" policy:
  https://support.google.com/googleplay/android-developer/answer/9900533
- Google Play Console Help, "Understanding Google Play's app account deletion requirements":
  https://support.google.com/googleplay/android-developer/answer/13327111
- Google Play Console Help, "Understanding subscriptions" (base plans, offers, eligibility,
  legacy price cohorts): https://support.google.com/googleplay/android-developer/answer/12154973
- Google Play Console Help, supported locations for developer and merchant registration:
  https://support.google.com/googleplay/android-developer/table/3539140
- Android Developers, subscription lifecycle (acknowledge within three days, grace period,
  account hold): https://developer.android.com/google/play/billing/lifecycle/subscriptions
- Android Developers, testing (licence testers, test tracks charge real money, Play Billing Lab,
  fast renewals): https://developer.android.com/google/play/billing/test/setup and
  https://developer.android.com/google/play/billing/test/subscriptions
- Android Developers Blog, 2020-04, reminder emails before a trial ends:
  https://android-developers.googleblog.com/2020/04/building-user-trust-through-more.html
- RevenueCat pricing: https://www.revenuecat.com/pricing
- RevenueCat webhooks (authorization header, five retries, "we recommend calling the
  `GET /subscribers`" endpoint after any webhook):
  https://www.revenuecat.com/docs/integrations/webhooks
- RevenueCat Capacitor installation: https://www.revenuecat.com/docs/getting-started/installation/capacitor
  and the npm registry for `@revenuecat/purchases-capacitor` 15.5.1 (peer: Capacitor 8 or newer).
- Paystack, transaction charges for South Africa:
  https://support.paystack.com/hc/en-us/articles/360009881920
- PayFast fees: https://payfast.io/fees/
- SARS, the compulsory VAT registration threshold raised from R1 million to R2.3 million from
  2026-04-01:
  https://www.sars.gov.za/faq/what-is-the-new-threshold-for-vat-registration/

## Not verified

- **South Africa's Play billing fee** after 2026-12-31: not yet published by Google.
- **Whether Google's fee is taken on the price before or after VAT**, and so the exact rand
  amounts in the table. The table assumes after VAT is removed.
- **Whether Google still emails before a trial ends**, and when. The only source is from 2020.
- **Whether RevenueCat's 1%** applies to all sales in a month over $2,500 or only the part above
  it. Their own example suggests all of it.
- **RevenueCat's restore-behaviour options** by name: the page that lists them was not read. The
  design needs "keep with the original account"; the builder confirms it exists.
- **Whether a server can cancel a Google subscription** on a deleted account's behalf through
  RevenueCat.
- **Paystack's and PayFast's conditions for a South African business**, Paystack's payout fee,
  and how each handles a failed recurring payment. Paystack's own pricing page refused the fetch;
  the fees are from its support article.
- **How long tax records must be kept**, and the cooling-off rules for online sales: for the tax
  adviser and the lawyer.
- The rand value of $2,500.
