# Premium: subscriptions and the offline-region limit

Step 4 of the launch plan (`2026-12-21-launch-design.md`). Date: 2026-12-24. Status: **approved by
the owner on 2026-12-24.** The owner answered the first draft's nine questions and then the three
that selling on the website raised; all twelve are under "Decided by the owner". Lifetime stays
undecided until after the closed test, and one piece of set-up (a seller's address and telephone
number that are not the owner's own) blocks turning sales on. Lines marked *(my call)* are the
designer's, for the owner to check as each plan is built.

Facts about Google Play, RevenueCat, Paystack, VAT and the law were read on the web on 2026-12-24
and are listed under "Sources". What could not be confirmed is under "Not verified". The parts
about the law are a careful reading of public sources by someone who is not a lawyer. They are
**not legal advice**.

## Intent

Spoorsny should earn money from people who want more of it, without ever making anyone less safe
for not paying. A hiker pays in the Android app through Google Play, or on the website by card.
Either way premium belongs to their account, so it is there on the website and on any phone they
sign in to, and nothing on a mountain depends on a payment check succeeding.

## Where things stand

- **Accounts** are live: `app_user` (V3), 15-minute access tokens and 60-day refresh tokens
  (`TokenService`), `GET /api/v1/me`, deletion, friends (V9). There is no notion of a paid account
  anywhere in the server or the app. Email verification is on the `security-fixes` branch, not yet
  on `main`.
- **Offline regions** are built (`app/src/lib/map/region-packs.ts`, `DownloadedMaps.svelte`,
  `RegionPackRow.svelte`, `FirstRun.svelte`, `ReadyCheck.svelte`). Any region downloads with no
  account and no limit.
- **Region pairs** exist in the data: `group` on a region and `groupOf()` in
  `app/src/lib/map/region.ts`; the two Drakensberg halves share the group `drakensberg`.
- **The map files are public.** They sit on R2 at tiles.spoorsny.app, and the free online map
  reads the same files a download does.
- **Photos** are built on the `photos` branch, not yet on `main`: a per-hike limit and a 500 MB
  per-account cap, both server settings, checked when the server signs an upload.
- **Watch lists and push alerts are not designed or built.** The Android project has no
  `google-services.json`, so the phone cannot receive push yet.
- **Terms of use do not exist.** The privacy policy (`/privacy`) does.
- The app is on Capacitor 8.6. Email goes out through Resend behind the `Mailer`.

## Decided by the owner

### On 2026-12-21 and 2026-12-22 (the launch design)

- One offline region free; every other offline region is premium, updates included. The online map
  is free. Some region pairs count as one (the Drakensberg, north and south).
- The route planner is free. Closure and fire notices are free, as safety; only watch lists and
  push alerts are premium. Turn-back time, finish time and plain-words conditions are free.
- Photos on a hike: 20 free, 100 premium. A supporter badge, with no advantage.
- A 7-day trial with a reminder before the first charge; monthly and yearly; a lower yearly rate
  for closed testers, kept for as long as they subscribe.
- No family plans, trip passes, club plans or gifts.
- Premium belongs to the account, and the server keeps the record.
- The publisher is Student Trove. Launch is the web and Android; the iPhone follows.

### On 2026-12-24 (answers to this design's first draft)

1. **RevenueCat** handles Google Play purchases, as the owner has done for Student Trove's other
   apps.
2. **The website sells at launch too**, through **Paystack**. Both feed one entitlement on the
   signed-in account, which holds on the website and in the Android app alike. (The first draft
   recommended Android only; this overrides it.)
3. When premium ends, extra maps **work for 7 more days, then pause**; subscribing again restores
   them without a download.
4. A free hiker **may change their free map once every 30 days**.
5. Closed testers have **premium free during the test**, then are offered R299 a year.
6. **R49 a month, R399 a year, R299 a year for testers** for the closed test; final prices after.
7. Photo storage: **500 MB free, 5 GB premium**.
8. **Only a paid subscription shows the supporter badge.**
9. **No lawyer.** The terms of use are written in-house, in plain language. This document sets out
   what they and the purchase screens must contain, from public sources.

### On 2026-12-24 (the three questions the website raised)

A. **The website's free week asks for a card first**, as Google Play does.
B. **Card subscriptions: a full refund within 7 days of any payment, and the unused whole months
   of a yearly plan on request.**
C. **The website shows a seller's address and telephone number that are not the owner's home
   address or personal phone.** Student Trove's registered details are the owner's personal ones,
   so they are not published. Which address and number are used instead (for example a
   virtual-office or registered-address service, and a separate business number) is for the owner
   to arrange. It is on the set-up list as a **blocker for turning web sales on**. No real address
   or telephone number is ever written into this repository: the site reads them from deployment
   settings.

**Still undecided, as agreed:** lifetime, until after the closed test.

## Goals

1. A signed-in hiker can start a trial, subscribe, cancel and come back, in the Android app
   through Google Play or on the website by card.
2. Premium follows the account: sign in anywhere and it is there, with no store step.
3. The server knows, within a minute or two, when a subscription from either side starts, renews,
   is cancelled, is refunded or fails to renew.
4. Nobody is sold premium twice, and nobody gets two free weeks.
5. The offline-region limit, the photo limit and the supporter badge work as decided. Watch lists
   and push alerts have a rule ready for when they are built.
6. Every payment path in the quality bar can be tested end to end before real money is involved,
   and once with real money on each side before launch.

## Non-goals

- Building the premium features themselves (watch lists, push, the trip planner, weather along the
  route, cues, PDF maps, stats, 3D). Each has its own design. This document gives them one question
  to ask ("is this account premium?") and one page to send people to.
- The iPhone, lifetime, family plans, trip passes, gifts, promo codes for the public.
- Paying by EFT or anything but a card on the website. Paystack's subscriptions charge cards only.
- Hiding the map files behind sign-in.

## Anti-goals: this fails, however well it works, if

- a hiker with no signal loses a map that was working, because a check could not be made;
- anything safety-related sits behind the paywall or behind an upgrade prompt: the emergency
  sheet, closures and fire notices, the forecast and conditions, turn-back time, recording,
  position, reports, and the one free offline map;
- someone is charged without having seen the price, the renewal and how to cancel, is charged
  twice for the same thing, or is charged after deleting their account without having been told;
- the Android app is taken off Google Play because it pointed people at the website's card payment;
- the app nags: a pop-up at start-up, a countdown, a prompt in hiking mode;
- a lapse deletes anything: maps, photos, a watch list.

## Two ways to buy, one entitlement

```
Android app ── RevenueCat ── Google Play ──┐
                                           ├──> our server: one record per account ──> app and website
Website ────── Paystack (card) ────────────┘
```

- The server holds the only answer to "is this account premium?". The app and the website both ask
  the server, never RevenueCat or Paystack.
- A subscription row has a `source`: `PLAY` or `WEB`. Premium is on when any source says yes.
- RevenueCat and Paystack are cashiers. Each tells the server when something changes; the server
  then asks that cashier for the current state and writes it down.

## The Google Play side

### What Google requires and charges

- An app on Google Play that sells a subscription for use in the app must use Google Play's
  billing for it (Payments policy, section 2). See "What the Android app may say about the
  website" for the rule that shapes the app's screens.
- **The fee today** in South Africa is 15% on subscriptions.
- **The fee is changing in a week.** Google is splitting its charge into a service fee (10% on
  subscriptions) and a billing fee for using Play's own billing (5% in the United States, the
  United Kingdom and the EEA, where this began on 2026-06-30). Google's timetable lists South
  Africa for **2026-12-31**. The billing fee for South Africa is "forthcoming". If it is also 5%,
  the total stays 15%.
- **VAT.** For buyers in South Africa, Google works out, charges and pays over the 15% VAT on
  purchases through Play's billing; prices shown to buyers include it. For a developer in South
  Africa, VAT also applies to Google's fee.
- South Africa is supported for developer and merchant registration, paid out in rand.

### RevenueCat

RevenueCat's Capacitor plugin (`@revenuecat/purchases-capacitor`, version 15.5, needs Capacitor 8
or newer, which the app has) shows Google's purchase sheet. RevenueCat checks every purchase with
Google, follows renewals, cancellations, refunds and payment failures, and tells our server through
a webhook. It is free until the app takes $2,500 in a month before Google's cut, then 1%.

Talking to Google directly was the alternative (no third party, two to three weeks more work in
the cases hardest to test). The owner chose RevenueCat.

**RevenueCat does not handle the website's sales.** *(my call)* Its web billing runs on Stripe or
Paddle, not Paystack. It has an "external purchases" interface, in beta, through which Paystack
sales could be reported to it. That would put a beta service between a card payment and the
account, and count web sales towards the 1%, to gain one combined dashboard. Our server is already
the single record, so **Paystack reports to our server only**. The admin page shows both sources
side by side.

### Products in Google Play

One subscription, `premium`, with three base plans *(my call on names)*:

| Base plan | Price | Who sees it |
|---|---|---|
| `monthly` | R49 a month | Everyone |
| `yearly` | R399 a year | Everyone |
| `yearly-tester` | R299 a year | Accounts marked as closed testers |

- Each base plan carries one offer: **7 days free**, eligibility "new customer acquisition", which
  Google enforces per Google account (never had this subscription). The app offers it only when
  our server also says this account has not had a trial (see "The trial").
- **Grace period on**, at Google's default. While a payment is being retried the hiker keeps
  premium. **Account hold on**, at Google's default (60 days less the grace period): premium is
  off, and fixing the card brings it back with no new purchase.
- Pause is off. Resubscribe is on.
- Switching monthly to yearly is offered from the Premium page; Google's sheet handles the money.

## The website side: Paystack

Paystack's developer pages refused to be fetched, so the mechanics below come from Paystack's
support articles, its published API description, and general knowledge of how it works. Each point
that rests on the last of these is listed under "Not verified", and plan 3 begins by proving them
in Paystack's test mode.

### What Paystack needs and charges

- **To go live as a registered business:** the CIPC registration certificate and enterprise
  number, a bank confirmation letter for the business's own account dated within six months, and
  the details of at least one director.
- **Fees:** 2.9% + R1 on a South African card, 3.1% + R1 on a foreign one, VAT on the fee extra.
- **Payouts:** to the business's bank account on the second working day after a payment, with no
  payout fee.
- **Subscriptions are charged to a bank card only.**

What reaches Student Trove, before VAT on Paystack's fee, **if Student Trove is not a VAT vendor**
*(my arithmetic)*:

| Price | Paystack's fee | Reaches Student Trove | Through Play, for comparison |
|---|---|---|---|
| R49 a month | R2.42 | about R46.50 | about R36 |
| R399 a year | R12.57 | about R386 | about R295 |
| R299 a year (testers) | R9.67 | about R289 | about R221 |

If Student Trove is a VAT vendor, 15/115 of each web price is VAT and the web figures become about
R40, R334 and R250.

### Plans

Three Paystack plans in rand, matching Play: `premium-monthly` (R49, monthly), `premium-yearly`
(R399, annually), `premium-yearly-tester` (R299, annually). The prices are the same on both sides.
*(my call: one price everywhere is simpler to explain than a web discount, and the app could not
mention a discount anyway)*

### Buying

1. The hiker is signed in on the website, with a verified email address, and picks a plan on
   `/premium`.
2. A **review step** on our own page: the plan, the price, when the first charge is, that it
   renews, how to cancel, the refund promise, and links to the terms. Buttons: "Continue to
   payment", "Change plan", "Cancel". (The law asks for this step; see "What the terms and
   purchase screens must contain".)
3. The page calls `POST /api/v1/billing/paystack/checkout` with the plan. The server refuses (409)
   if the account already has a live subscription from either side, and refuses the tester plan to
   an account that is not a tester. Otherwise it starts a Paystack transaction on that plan,
   carrying the account's id, and answers with Paystack's payment address.
4. The browser goes to **Paystack's own payment page**. Card details are typed there and never
   reach Spoorsny.
5. Paystack sends the browser back to `/premium/done`. The page calls
   `POST /api/v1/billing/paystack/confirm` with the transaction reference.

### How a web purchase is verified

- On `confirm`, the server asks Paystack for that transaction with its secret key and checks that
  it succeeded, that the amount and currency are the plan's, and that the account id it carries is
  the caller's. Only then does it write the `subscription` row. The reference sent by the browser
  is a pointer, never proof.
- Separately Paystack calls `POST /api/v1/billing/paystack/webhook` for every change. The server
  checks the signature Paystack puts on each call (a keyed hash of the exact bytes received, made
  with a secret only Paystack and the server hold), records the event id so that a repeat is
  ignored, then **asks Paystack for the subscription's current state** and writes that. As with
  RevenueCat, the webhook is a nudge, never the truth.
- A hiker who closes the tab before coming back is still covered: the webhook does the same work.
- The daily job re-asks Paystack for every web subscription whose paid-up date has passed.

### Renewal, and a renewal that fails

- **Renewal:** Paystack charges the saved card on the due date and tells the server. Each
  successful charge sends the hiker a receipt by email (below).
- **A failed renewal.** Paystack marks the subscription as needing attention and tells the server.
  Its support pages describe no retries, so the retrying is ours:
  - The subscription goes to `GRACE` for **7 days** *(my call)*; premium stays.
  - The hiker gets an email at once, and on days 3 and 6: "We could not take your payment. Update
    your card to keep Premium", with Paystack's card-update link.
  - The server tries the charge again on days 3 and 6, and at once when the card is replaced.
  - After 7 days with no payment the subscription is `EXPIRED`. The extra maps then have their own
    7 days, as for any lapse. There is no account hold on the web: subscribing again is a new
    purchase.
- **A card about to expire:** Paystack warns the server ahead of time; the hiker gets one email
  with the card-update link.

### Cancelling

- **From our own account page**, in one tap, with no call or email needed: "Cancel renewal". The
  server tells Paystack to stop renewing. State becomes `CANCELLED`; premium stays to the paid-up
  date. "Turn renewal back on" is offered until then.
- The same button is in the Android app for a web subscription (see "Managing it from the other
  side").

### Refunds

- **The promise on the web** (owner, 2026-12-24): within 7 days of any payment, a full
  refund for the asking; and on a yearly plan cancelled part-way, the unused whole months back on
  request.
- **How:** the hiker writes to us, or taps "Ask for a refund" on the account page, which emails
  the owner. The owner refunds from the admin page, which asks Paystack to return the money to
  the card. Paystack tells the server when it is done.
- **What the server does:** a full refund of the latest payment makes the subscription `REVOKED`
  and premium ends at once. A part refund stops renewal and sets the paid-up date to the end of
  the current month.

### Receipts

After every web payment the server emails a receipt and keeps it under "Payments" on the account
page: Student Trove's full name (and VAT number if it has one), the date, what was bought, the
price, any VAT shown separately, and the total. These can be opened and saved for as long as the
account exists.

### VAT on web sales

Google handles VAT on Play sales. On the website, **Student Trove is the seller**, so:

- From 2026-04-01 a business must register for VAT once its taxable sales exceed **R2.3 million**
  a year, and may register voluntarily above R120,000 (SARS).
- VAT is 15%, charged by registered vendors.
- A vendor's advertised prices must include VAT (section 65 of the VAT Act, as reported; SARS's
  guide says all prices charged, advertised or quoted must include VAT).
- So the website always shows **one final price**: R49, R399, R299. Nothing is added at payment.
- A server setting says whether Student Trove is a vendor, with its VAT number. When it is, the
  review step says "includes VAT" and each receipt shows the VAT amount. When it is not, neither
  mentions VAT.
- Whether Play income counts towards the threshold, and how the two income streams are booked, is
  for the tax adviser already on the owner's list.

## What the Android app may say about the website

Google's Payments policy, read 2026-12-24:

- Section 4: outside named exceptions, an app "may not lead users to a payment method other than
  Google Play's billing system". That covers the store listing, and in the app any "webviews,
  buttons, links, messaging, advertisements, or other calls to action", and sign-up flows that
  lead there.
- Google's own explanation of the policy says an app may let someone sign in and use something
  "paid for somewhere else", and that "outside of your app, you are free to communicate with your
  users about alternative purchase options", by email for instance.
- Sections 8 and 9 allow another billing system in the app, or a link out, only for apps enrolled
  in Google's programme for eligible regions. That programme is due in South Africa on 2026-12-31,
  and a purchase made through such a link still pays Google's 10% service fee.

**So, in the Android app:**

- Premium is sold only through Google Play. The app never mentions the website's price, card
  payment, or that subscribing is possible there. No link, no wording, no hint.
- A hiker who subscribed on the website signs in and has premium. That is allowed.
- For that hiker the Premium page says "Your Premium is paid by card through your Spoorsny
  account", with the plan and dates. It offers "Cancel renewal" (a call to our server, no payment
  page involved) and "Email me a link to change my card". It carries **no link to the website**.
  *(my call: the cautious reading; an emailed link is communication outside the app)*
- The app's links to the terms and the privacy policy go to pages that carry no buy button.
- Spoorsny does **not** enrol in Google's link-out programme at launch. *(my call: it would add
  Google's reporting duties and 10% to web sales that come from the app, for little gain)*

**On the website** anything may be said: both ways to pay, and a link to the Play Store.

**By email** (receipts, reminders, the day-5 trial email) either way to pay may be mentioned.

## The server

### Where the entitlement lives

New tables *(names are the builder's; migration numbers are the next free ones at build time,
after whatever `security-fixes` and `photos` take)*:

- **`subscription`**: one row per subscription a person holds. `user_id`, `source` (`PLAY`,
  `WEB`; `APP_STORE` later), `plan` (`monthly`, `yearly`, `yearly-tester`), `state`,
  `period_end`, `will_renew`, `trial`, `grace_ends_at`, `environment` (`PRODUCTION` or
  `SANDBOX`), the cashier's reference, `started_at`, `updated_at`.
- **`payment`**: one row per web payment and refund, for receipts and the accounts: amount, VAT
  if any, date, Paystack's reference. (Play payments stay in Google's and RevenueCat's records.)
- **`premium_grant`**: premium given without payment. `user_id`, `reason` (`TESTER`, `SUPPORT`,
  `OWNER`), `ends_at` (may be empty), who gave it, when.
- **`billing_event`**: every webhook received from either cashier, with its id (unique, so a
  repeat is ignored), source, type, account and time.
- **`trial_card`**: a one-way hash of each card that has started a web trial.

And on `app_user`: `founding_tester`, `trial_used_at`, `free_region_group` and
`free_region_chosen_at` (see the offline limit), `show_supporter_badge` (default true).

**The states**, and whether each gives premium:

| State | Meaning | Premium | Play | Web |
|---|---|---|---|---|
| `TRIAL` | In the free week | Yes | ✓ | ✓ |
| `ACTIVE` | Paid and renewing | Yes | ✓ | ✓ |
| `CANCELLED` | Will not renew; paid time remains | Yes, until `period_end` | ✓ | ✓ |
| `GRACE` | Renewal payment failing; being retried | Yes | Google retries | We retry, 7 days |
| `ON_HOLD` | Payment failed past the grace period | No | ✓ | not used |
| `EXPIRED` | Ended | No | ✓ | ✓ |
| `REVOKED` | Refunded or charged back | No, at once | ✓ | ✓ |

**One rule, in one place:** an account is premium when it has a subscription, from any source, in
a "yes" state whose environment counts (below), or a grant that has not ended. A `PremiumService`
answers that for every other part of the server. It reads the database each time; the answer is
not put in the access token, so a refund takes effect at once and not 15 minutes later.

### How a Play purchase is verified

1. The app must be signed in to buy. It gives RevenueCat the account's id (the UUID, nothing else)
   as the customer's identity before showing prices.
2. The hiker buys. Google takes the payment; RevenueCat checks the purchase with Google and
   acknowledges it. (Google refunds any purchase not acknowledged within three days.)
3. The app calls `POST /api/v1/me/premium/refresh`. The server asks RevenueCat's API for that
   account's subscriptions, with a secret key only the server holds, writes the `subscription`
   row and answers with the new state.
4. Separately, RevenueCat calls `POST /api/v1/billing/revenuecat` for every change. The server
   checks the shared secret in the `Authorization` header, records the event id, then asks
   RevenueCat for the account's current state and writes that. RevenueCat itself recommends this.
5. The daily job re-asks for every subscription whose `period_end` passed more than a day ago.
   RevenueCat retries a failed webhook five times over about 80 minutes; this covers a longer
   outage of ours.

Nothing the phone or the browser sends is believed on its own.

**Test purchases.** Google's licence-tester purchases arrive marked `SANDBOX`; Paystack's test
mode uses separate keys, and its events are marked the same way. The live server counts a
`SANDBOX` subscription only for an account with the `ADMIN` role or a `TESTER` grant, so a test
card can never unlock a stranger's account. *(my call)*

### What the app and the website ask

`GET /api/v1/me/premium` (signed in) answers:

- `premium` (boolean), `until` (when it ends if nothing changes; empty for an open grant),
- `state`, `plan`, `source`, `willRenew`, `trial`, `graceEndsAt`,
- `canBuy` (false while a live subscription exists on either side),
- `foundingTester`, `trialAvailable`,
- `freeRegionGroup`, `freeRegionChangeFrom`,
- `limits`: `photosPerHike`, `photoBytes`.

The app fetches it at start-up, on sign-in, on coming back to the foreground, after a purchase,
and when the Premium page opens, and keeps the last answer with the time it was given. The website
fetches it when a signed-in page loads.

Other new endpoints: the Paystack three above; `POST /me/premium/cancel`, `/resume` and
`/card-link` (web subscriptions only); `GET /me/premium/payments`; and for the admin, refund,
grant, tester codes, and moving a subscription between accounts.

### Through a subscription's life, side by side

| | Bought in the app (Play) | Bought on the website (Paystack) |
|---|---|---|
| Renewal | Google charges; RevenueCat tells us | Paystack charges; tells us; we email a receipt |
| Payment fails | `GRACE` (Google retries), then `ON_HOLD`, then `EXPIRED` | `GRACE` for 7 days (we retry and email), then `EXPIRED` |
| Cancel | In Google Play | On our account page, or in the app |
| After cancelling | Premium to the paid-up date; can be turned back on in Google Play | The same; turned back on from our page |
| Refund | Through Google Play, or by us through Google | By us through Paystack |
| After a full refund | `REVOKED`, premium ends at once | The same |
| Change card | In Google Play | Paystack's card-update link |
| Receipts | Google's emails | Our emails, and the account page |
| Trial | Google's offer | Our own, with the card saved first |

### One account buying on both sides

**Prevented in the interface.** While `canBuy` is false, neither the app's Premium page nor the
website's shows a buy button. Each shows the plan, where it is paid, and how to manage it. This
includes `GRACE` and `ON_HOLD`: the page says to fix the payment where it was made.

**Refused by the server where it can be.** `checkout` answers 409 for an account with a live
subscription. The server cannot refuse a Play purchase in advance, since Google makes the sale.

**If it happens anyway** (two devices at once, an old version of the app):

- Both rows are kept. Premium is on, and `until` is the later of the two dates. Nobody loses
  anything.
- The server at once tells Paystack to stop renewing the web subscription, since that is the one
  we control, and marks it for a refund of its latest payment.
- The owner gets an email and sees it in the admin list, and makes the refund there. The hiker
  gets an email: "You subscribed twice. We have stopped the card subscription and are refunding
  it. Your Google Play subscription carries on."
- If the Play one is the mistake, the owner refunds that through Google instead.

**Changing sides on purpose:** cancel, let it run to its date, then subscribe on the other side.

### Managing it from the other side

| Paid through | Seen on the website | Seen in the Android app |
|---|---|---|
| Google Play | "Paid through Google Play on your Android phone." A link to Google Play's subscription page. | Plan, dates, "Manage in Google Play". |
| The website | Plan, dates, "Cancel renewal" or "Turn renewal back on", "Change card", "Payments", "Ask for a refund". | "Paid by card through your Spoorsny account." "Cancel renewal", "Email me a link to change my card". No link to the website. |

### A new phone, and the wrong account

- **A new phone, whichever side the purchase was made on:** sign in. `GET /me/premium` says yes.
  Nothing else is needed and no store is involved. For a web purchase this is the whole story.
- **"Restore purchases"** on the app's Premium page is for the rare case where Google has a
  subscription and our server does not know (a purchase finished while the server was down). It
  asks RevenueCat to re-read the phone's Google account and then calls `refresh`.
- **One Google account, two Spoorsny accounts:** a Play subscription stays with the Spoorsny
  account that bought it. Restoring from another says "This Google account's subscription belongs
  to another Spoorsny account. Sign in to that one, or write to us." An admin can move one by
  hand. If the first account has been deleted, the subscription moves to the new one.
- **Signing out** on a phone leaves premium with the account. The phone goes back to free.

### Deleting an account that has a subscription

- **A web subscription:** the server stops its renewal as part of the deletion. The delete step
  says so, and that the paid time already bought is given up unless a refund is asked for first.
- **A Play subscription:** Google does not cancel it because our account is gone. The delete step
  says "Your subscription is billed by Google Play and deleting your account does not cancel it.
  Cancel it first", with a button to Google Play's subscription page. Deleting is still allowed,
  and the confirmation email repeats the warning. *(the builder checks whether the server can
  cancel it through RevenueCat or Google, and does so if it can)*
- The `subscription`, `payment` and `billing_event` rows of a deleted account are kept, tied to
  the marker row and no name, for as long as tax records must be kept. POPIA allows keeping a
  record where a law requires it (section 14(1)(a)).

### What the app does with no signal

A hiker on a mountain with no signal must never lose a map because a check failed. The rules, in
the app, the same whichever side the purchase was made on:

1. **A fresh answer from the server always wins.** Only a fresh answer can take premium away.
2. **No answer** (no signal, the server is down, an error, a session that has ended by itself):
   the app keeps the last answer it had.
   - If that answer was premium and renewing, premium continues for up to **30 days** past
     `until`, so a renewal that happened while the phone was out of reach costs the hiker nothing.
   - If it was premium and not renewing, premium continues to `until`.
3. **Downloaded maps are never touched without a fresh answer**, whatever rule 2 says.
4. **Never during a hike.** While a recording is running, nothing about the maps changes, fresh
   answer or not. Any change waits until the hike is saved.
5. **Nothing is ever deleted.** A map that premium no longer covers is paused, not removed.
6. The limit is applied **when a download starts**, and a download needs a connection anyway, so
   the one moment the app must ask is a moment it can.

## How each lever is enforced

| Lever | Enforced | How |
|---|---|---|
| Offline regions beyond the free one | **In the app only** | The Download button; see below |
| Photos on a hike, 20 or 100 | **On the server** | When signing the upload |
| Photo storage, 500 MB or 5 GB | **On the server** | The existing cap, two sizes |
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
- **Changing it: once every 30 days** (owner, 2026-12-24). Changing asks first: "Make the
  Cederberg your free offline map? The Cape Town map will be paused on this phone. You can change
  again after 23 January." The server holds the date for signed-in accounts; signed out, the
  phone does.
- The Hex River satellite pack follows its region: usable offline when the Hex River is the free
  map or the account is premium. *(my call, until satellite imagery has its own design)*

**A second region, without premium.** The row's button reads "Download 46 MB" as now. Tapping it
opens a sheet in place of the download (see "The paywall and upgrade moments"). Nothing else in
Downloaded maps changes.

**With premium.** No limit.

**When premium lapses** (owner, 2026-12-24). The free map keeps working. For the others:

- **For 7 days after premium ends they work as before.** A line on Downloaded maps says "Premium
  ended on 14 March. These maps stay on this phone until 21 March."
- **After that they are paused**: the files stay on the phone, the row says "Paused · on this
  phone, 46 MB" with Delete, and the map of that region comes from the site when there is signal,
  as for any region not downloaded. With no signal the existing notice shows, with one more line:
  "It is paused because Premium ended."
- Pausing follows the offline rules: only after a fresh "not premium" from the server, and never
  while a hike is being recorded.
- **Subscribing again**, on either side, un-pauses every map at once, with nothing to download.
- If the hiker had no free map chosen, the app asks once which to keep, offering the one the map
  was last on.
- During `GRACE` nothing changes. During `ON_HOLD` the 7 days run from the day the hold began.

In code, pausing is "do not register this region's files": `checkRegionPack` skips `serve()` for a
paused region and reports a new status. Nothing in the download, swap or tidy-up logic changes.

**Before a hike.** `ReadyCheck` offers to download the region's map before Start hike. When that
download is not allowed it says, in one plain line, "This region's map is not on this phone.
Offline maps beyond your free one are part of Premium." with "See Premium" as a text link.
**Start hike is never blocked.**

### Photos

- The per-hike limit the server already checks becomes 20 for a free account and 100 for a premium
  one, read from `PremiumService`. Photos on a place visit count the same way, per visit.
- The per-account cap: 500 MB free, 5 GB premium (owner, 2026-12-24), both server settings.
- At the limit the app says "20 photos on this hike. Premium allows 100." with "See Premium". The
  photos already chosen stay in the queue.
- **On lapse nothing is removed.** A hike with 60 photos keeps all 60. No more can be added to
  that hike while it is over 20, nor to the account while it is over 500 MB.

### Watch lists and push alerts

Neither is built. When their design is written it follows these rules:

- Saving a route to a watch list, and reading the list, answer 403 with the problem type
  `premium-required` to a free account. The app shows the upgrade sheet on that answer.
- The job that sends alerts checks `PremiumService` for each recipient as it sends.
- **On lapse the list is kept and goes quiet**, read-only, with "Alerts are paused".
- Closure and fire notices on a route are never part of this: they show to everyone.
- Push needs a Firebase project and `google-services.json`, which belong to that design.

### The supporter badge

- A small mark beside the name on the profile, in the friends list and beside comments. The server
  adds `supporter: true` to those answers for an account with a **paid** subscription from either
  side and `show_supporter_badge` on. A trial or a grant does not earn it (owner, 2026-12-24).
- A switch in Settings hides it. It disappears when premium ends. It does nothing else.

## The trial

Seven days free on every plan, on both sides, **once per person**.

**On Google Play** it is Google's offer: a payment method up front, the first charge on day 7
unless cancelled.

**On the website it works the same way** (owner, 2026-12-24: a card first):

1. At the review step the page says "7 days free, then R399 a year. Your card is saved now and
   first charged on 14 March."
2. On Paystack's page the hiker's card is checked with a R1 charge, which the server refunds at
   once. The page says so beforehand: "Your bank may show a R1 check, which is returned."
3. The server sets up the subscription to take its first payment 7 days later, and records the
   account as `TRIAL` until then.
4. Cancelling during the week stops the subscription before any charge.

If Paystack cannot delay a first charge in this way, the server keeps the saved card's token and
starts the subscription itself on day 7. Either way the test is the same: no money moves before
day 7.

**One trial per person, across both sides:**

- `trial_used_at` on the account is set by whichever side starts a trial first.
- The website offers a trial only when it is empty. Otherwise the button reads "Subscribe" and the
  first charge is immediate. The server decides; the page only displays.
- The app offers Google's trial only when `trialAvailable` is true. Otherwise it buys the plain
  base plan with no offer. Google separately refuses a second trial to the same Google account.
- A card that has already started a web trial cannot start another on a different account
  (`trial_card`).
- What remains: a new Spoorsny account with a new Google account or a new card. Accepted.

**The reminder before the first charge**, the same on both sides:

1. **Our email on day 5**, through the `Mailer`: "Your free week ends on Friday 14 March. You'll
   be charged R399 then, and each year after. To stop, cancel here", pointing to Google Play or
   to our account page as fits.
2. A line on the Premium page throughout the trial, and a notice in the app on day 5.
3. Google's own email, for Play trials. Google said in 2020 that it sends one; that could not be
   confirmed as current, so it is not relied on.

A trial gives everything premium gives except the badge. Cancelling during it keeps premium to the
end of the week.

## Closed testers

- **During the test, testers have premium free** (owner, 2026-12-24), by a `TESTER` grant with an
  end date near the end of the test.
- **How a tester is marked:** the owner makes a tester code in the admin page (a short code, a
  cap on how many accounts may use it, an expiry). It goes out with the Play closed-test
  invitation as `spoorsny.app/t/<code>`. Opening it signed in sets `founding_tester` and adds the
  grant. One code per club, so the owner can see where testers came from.
- **The tester rate, on either side:** an account with `founding_tester` sees R299 a year in place
  of R399, and the ordinary monthly.
  - In the app: the `yearly-tester` base plan.
  - On the website: the `premium-yearly-tester` plan. The server will not start a checkout on it
    for any other account, so on the web the rule cannot be got round.
- When the grant ends, the Premium page says "Thank you for testing. Your price is R299 a year for
  as long as you stay subscribed."
- **Kept for as long as they subscribe:** the plan renews at R299 until they cancel. If it
  expires, the tester rate is offered again for 60 days, then no more. A tester who never
  subscribes keeps the offer until 30 days after the public launch. *(my call on both periods)*
  A tester may move from one side to the other at R299 within those 60 days.
- A raised public price later does not touch them: theirs is a different plan on both sides.
- The few testers who run the payment tests are also Google **licence testers**, so they can use
  Google's test cards and fast renewals. Everyone else in the closed test who subscribes pays real
  money. That is wanted: "testers say they would pay" is best answered by the number who do.

## The paywall and upgrade moments

No hard sell. The rule for every prompt: it appears only because the hiker tapped something that
premium does, it says in one sentence what that is, and "Not now" closes it with nothing lost.

### The Premium page

In the app it is reached from Settings ("Spoorsny Premium"), from the Account page, and from any
upgrade sheet. On the website it is `/premium`, linked from the menu and the Account page.

- **Top:** one sentence. "Premium keeps every region on your phone, and pays for the maps and
  guides to keep growing."
- **What you get:** a short list of what exists in this version, and only that. At launch: every
  offline region with updates; 100 photos on a hike and more storage; the supporter badge. Each
  later feature joins the list when it ships, never before.
- **What stays free:** a second list, as prominent as the first. The online map, one offline
  region, every written guide, recording, the route planner, closures and fire notices, the
  forecast and conditions, turn-back time, friends, reviews, search, exporting your data.
- **The plans:** two rows, yearly first. "R399 a year" with "R33.25 a month" under it, and "R49 a
  month". A tester sees R299 with "Closed tester price" beside it.
- **The terms, on the page, not behind a tap:** "7 days free, then R399 a year until you cancel.
  Renews each year. Cancel any time. We'll remind you two days before the first charge."
- **One button:** "Start 7 days free", or "Subscribe" where no trial is available.
  - In the app it opens Google's purchase sheet. Prices come from Google at the time.
  - On the website it opens the review step, then Paystack.
- **Below:** "Restore purchases" (app only), "Terms", "Privacy".
- **Signed out:** the button reads "Sign in to subscribe", with "Premium belongs to your account,
  so it follows you to a new phone."
- **Already premium:** no button. The plan, where it is paid, the next charge or end date, the
  managing actions from the table above, and the badge switch.
- With no signal the app's page shows the lists and "Connect to see prices".

**The website's page also says** that Premium can be bought in the Android app, with the Play
Store link, and under the plans carries the seller's details the law asks for (below). The
website's offline-maps line reads "on your Android phone", since the website itself is online
only.

### The upgrade moments (in the app)

1. **A second offline region.** A sheet: "Your free offline map is Cape Town. Premium keeps every
   region on your phone." Buttons: "See Premium"; "Make the Cederberg my free map" (or "You can
   change your free map after 23 January"); "Not now".
2. **Before a hike**, in `ReadyCheck`: the one line described above.
3. **The 21st photo on a hike:** the one line described above. The website shows the same line.
4. **Watch this route** (when built): a sheet of the same shape.
5. **Premium ended:** one notice, once, the next time the app opens with signal: what has changed
   and by when, and "See Premium". Then only the line on Downloaded maps.
6. **A payment problem:** a line on the Premium page and one notice. No more.

### Where nothing about premium ever appears

Start-up; first run; hiking mode, in all of it; the emergency sheet; the closure and fire notices;
the forecast and conditions; the turn-back and finish times; the no-signal notice over the map
(beyond the one explanatory line); search results. There are no timers, no "limited offer", no
badges on the tab bar, and no second prompt for something already declined in the same session.

## What the terms and the purchase screens must contain

The owner has decided against a lawyer. This section is a reading of public sources, set out so
that the in-house terms can be written against a checklist. **It is not legal advice**, and where
the reading is unsure it says so here and under "Not verified".

### From Google Play's subscriptions policy (the app's purchase screen)

Read 2026-12-24. The app must:

- "clearly and explicitly disclose" the offer terms, the cost, and "the frequency of your billing
  cycle", and say whether a subscription is needed to use the app. It is not: say so.
- show this without any further tap.
- for a free trial, say how long it lasts, what it costs afterwards, how and when it becomes paid,
  and how to cancel before it does.
- say how to manage and cancel, and give an easy way to cancel from inside the app (a link to
  Google Play's subscription centre is enough).
- tell subscribers of any change to the subscription, cancellation or refund terms.

### From the Electronic Communications and Transactions Act, 2002 (the website's sales)

Chapter VII applies to electronic transactions with consumers. Read from a published copy of the
Act's text; the government's own file is a scan that could not be read by machine.

**Section 43(1): what the website must make available.** The Premium page, the review step and a
"Seller" block in the footer between them carry:

| The Act asks for | Where Spoorsny puts it |
|---|---|
| Full name and legal status | Seller block: Student Trove and what kind of business it is |
| Physical address and telephone number | Seller block: an address and number that are not the owner's own (decision C; arranged at set-up) |
| Website and email address | Seller block |
| Membership of any self-regulatory body; any code of conduct | "None", unless the owner knows otherwise |
| For a company: registration number, office bearers' names, place of registration | Seller block |
| The physical address for receiving legal documents | Seller block |
| A description of the service, enough to decide on | The two lists on the Premium page |
| The full price, including all taxes and fees | The plan rows and the review step |
| The manner of payment | "By bank card, through Paystack" |
| The terms, and how to keep a copy | Link to `/terms`, which can be saved and printed |
| When the service is delivered | "Premium starts at once" |
| How to get a full record of the transaction | Emailed receipts and "Payments" on the account page |
| The return, exchange and refund policy | The refund promise, on the review step and in the terms |
| Any dispute-resolution code subscribed to | "None"; how to complain to us, and beyond us |
| The security and privacy policy for payment and personal information | Link to `/privacy`; "card details go to Paystack, never to us" |
| The minimum duration of a recurring agreement | "No minimum. Cancel any time." |
| The cooling-off right | The refund promise |

**Section 43(2): a chance to review, correct and withdraw** before finally placing the order. That
is the review step, with "Change plan" and "Cancel".

**Section 43(3):** if (1) or (2) is not met, the consumer may cancel within 14 days of receiving
the service. So the checklist above is worth getting exactly right.

**Section 43(5): a payment system that is "sufficiently secure"** by current standards. Paystack's
own hosted payment page is used for that reason, in place of a card form on our site.

**Section 44: cooling-off.** A consumer may cancel a transaction for services, with no reason and
no penalty, within seven days of concluding the agreement, and is owed a full refund within 30
days. Section 42(2) lists exceptions, one of which is services that began with the consumer's
consent before the seven days ended. Premium starts at once, so the exception may well apply.
Rather than rely on it, the refund promise gives the seven days anyway. That is simpler to
explain, and right either way.

### From the Consumer Protection Act, 2008

Read from the Act as published in the Government Gazette.

- **It applies** to every transaction in the Republic with a consumer (section 5), so to both
  sides' sales.
- **Section 14, fixed-term agreements.** If a yearly plan counts as a fixed-term agreement:
  - the consumer may cancel at any time on 20 business days' notice, and the supplier may charge
    only a reasonable penalty. *Covered by:* cancel any time, and unused whole months refunded on
    request with no penalty.
  - the supplier must give notice of the coming end of the term between 40 and 80 business days
    beforehand, with any changes and the consumer's options. *Covered by:* an email about 60
    business days before each yearly renewal, on both sides: the date, the price, any change, and
    how to cancel. A second, shorter reminder goes 7 days before.
  - at the end of the term the agreement continues month to month unless the consumer expressly
    ends it or agrees to another fixed term. *Not settled by this design:* whether a yearly plan
    that renews for a further year, which the hiker can leave at any time with their unused months
    refunded, satisfies this. Listed under "Not verified".
- **Section 16** (cooling-off after direct marketing) does not apply where section 44 of the ECT
  Act applies.
- **Section 22, plain language.** Anything the law requires to be shown must be in plain language.
  The terms are written the way the privacy policy is.
- **Sections 23 and 26** (price display and sales records) do not apply where section 43 of the
  ECT Act does; the receipts carry what section 26 lists anyway.

### From POPIA (payment and account data)

Read from the Act as published in the Government Gazette.

- **Section 18:** when collecting personal information, make the person aware of what is collected,
  the responsible party's name and address, the purpose, whether giving it is voluntary, who
  receives it, any transfer to another country and the protection there, and the rights to access,
  correct, object, and complain to the Information Regulator. *Covered by:* the privacy policy,
  extended as below, linked from the review step and the app's Premium page.
- **Section 21:** a written contract with each operator that it keeps the information secure.
  *Covered by:* RevenueCat's and Paystack's standard agreements, which the owner accepts when
  opening the accounts and keeps a copy of.
- **Section 72:** personal information may go to another country only on certain grounds, among
  them that the transfer is needed to perform a contract with the person, or the recipient is bound
  by rules giving similar protection. *Covered by:* the transfer to RevenueCat exists only to carry
  out the subscription the person asked for, and only an account id and purchase records go.
- **Section 14:** records are kept no longer than needed, unless a law requires it. *Covered by:*
  payment records kept for the tax period, without the name, after an account is deleted.
- Receipts and reminders are part of the service bought. No marketing email is sent on the
  strength of a purchase.

### What the terms of use say

Written in-house, in plain language, at `/terms`, dated, with earlier versions kept. They carry
the content licence left open on 2026-12-19, and for premium:

1. Who sells it: Student Trove, with the seller's details.
2. What premium is, and that the app works without it.
3. The plans and prices, that prices are final, and that a subscription renews until cancelled.
4. The free week: once per person, when the first charge is, and how to stop it.
5. How to cancel: in Google Play for a Play subscription; on the account page or in the app for a
   card subscription. Paid time already bought runs to its end.
6. Refunds: within 7 days of any payment, in full; on a yearly plan cancelled part-way, the unused
   whole months. For a Play subscription the refund is made through Google Play. Money is returned
   within 30 days, to the card or account it came from.
7. Reminders we send: before a trial's first charge, and before a yearly renewal.
8. A failed payment: 7 days to fix it, then premium ends.
9. What happens when premium ends: extra maps pause after 7 days; nothing is deleted.
10. One subscription per account; what we do if two are bought by mistake.
11. Fair use of photo storage, and the limits by plan.
12. Changes to price or terms: told by email at least 30 days ahead; a new price applies only from
    the next renewal; the closed-tester price and its conditions.
13. The maps and guides are an aid, not a guarantee of safety or of a route's condition.
14. Complaints: to us first, at the address given; then the National Consumer Commission; for
    personal information, the Information Regulator.

## Privacy policy

Added before either purchase screen ships:

- **What is kept about a subscription:** the plan, its state and dates, where it was paid, and the
  cashier's reference; for card payments, the amounts and dates. No card or bank details ever
  reach Spoorsny.
- **Who else handles it:**
  - Google Play, for purchases in the app: takes the payment and holds the payment details.
  - RevenueCat (United States), for purchases in the app: confirms them with Google for us. It
    receives the account's id, which is a random number, the purchase records, and the phone's
    country, system and app version; never the name or email address.
  - Paystack, for purchases on the website: takes the card payment. It receives the email address,
    the account's id, the amount, and the card details typed on its page.
  Each is named as an operator, with the country where known.
- **How long:** subscription and payment records are kept after an account is deleted, without the
  name or email, for as long as tax law requires.
- **The free-map choice**, the tester mark, and that a trial has been used, as account data. A
  one-way hash of a card used for a web trial, which cannot be turned back into the card.
- The data export gains the subscription and payment records.

## What Google Play requires of the app

- **Subscription disclosure** on the purchase screen, and **an easy way to cancel in the app**:
  covered above.
- **Nothing in the app or its store listing that leads to the website's payment**: covered above.
- **Account deletion** in the app and from a web link: both exist. The delete step gains the
  subscription warnings.
- **The store listing** says which features need a subscription and that the app is usable
  without one.
- **The Data safety form** gains purchase history.

## Set-up, done by the owner

None of this is needed for plan 1, which is built with no outside account. It can all be done
while plan 1 is being built. In the order the later plans need it:

**First, because two later steps publish it**

1. **A seller's address and telephone number that are not the owner's home or personal phone**
   (decision C). Student Trove's registered details are the owner's own. Something else is needed:
   for example a virtual-office or registered-address service for the address, and a separate
   business number. The address must be one where post and legal documents really do reach the
   owner. **Web sales are not switched on without it.** It is never written into this repository.
2. **Check what Google Play already shows, and will show, for the developer account.** Google's
   help page (read 2026-12-24) says:
   - for an **organisation** account Google Play displays the legal name, the legal address, the
     developer email address and the developer phone number, whether or not the developer earns
     money;
   - for a **personal** account it displays the legal name, the country and the developer email
     address, and "if you monetize on Google Play, Google displays your full address";
   - the legal name and address come from the linked Google payments profile;
   - the contact email, the contact phone number and an organisation's verification phone number
     are not shown.

   So setting up payments (item 4) may put the address on the payments profile in front of every
   visitor to the store page. **Before item 4:** open Play Console, Manage account, Account
   details, "Developer profile", which lists everything that may be shown publicly, and make sure
   the address and the developer phone number there are the ones from item 1.

**For plan 2 (buying in the app)**

3. **RevenueCat: decide which account and project Spoorsny goes under**, given the owner's
   existing use of RevenueCat for Student Trove's other apps. Then add the Android app
   (`za.spoorsny.app`) to it.
4. **Google Play Console, payments:** a payments (merchant) profile for Student Trove, with its
   bank account and tax details, after items 1 and 2. Google's checks on a new profile can take
   days.
5. **Google Play Console, the product:** the subscription `premium` with the base plans `monthly`
   (R49), `yearly` (R399) and `yearly-tester` (R299); a 7-day free-trial offer on each; grace
   period and account hold left on at their defaults; pause off, resubscribe on. Play Console
   offers products only after a build containing its billing library has been uploaded, so plan 2
   begins with a build for the owner to upload to the internal track.
6. **Google Play Console, licence testers:** the owner's Google account and one or two others, so
   test cards and fast renewals work.
7. **Connect the two:** the Google service account and real-time notifications that RevenueCat
   asks for, following RevenueCat's own steps.
8. **Hand over for the server:** RevenueCat's secret API key and a webhook secret of the owner's
   choosing, set as Fly secrets; RevenueCat's public Android key for the app.

**For plan 3 (buying on the website)**

9. **Paystack:** an account for Student Trove as a registered business. Paystack asks for the CIPC
   registration certificate, the enterprise number, a bank confirmation letter for the business's
   own account dated within six months, and the details of at least one director.
10. **Paystack's test keys**, which are all plan 3 needs to begin. The three plans
    (`premium-monthly` R49, `premium-yearly` R399, `premium-yearly-tester` R299) are made in test
    mode by the builder and in live mode by the owner.
11. **Hand over for the server:** Paystack's test and live secret keys as Fly secrets; the webhook
    address entered in Paystack's dashboard (the builder gives it).
12. **The rest of the seller's details** for the website's seller block: Student Trove's full
    registered name and what kind of business it is, its registration number and place of
    registration, its office bearers' names, and the address and number from item 1. Given to the
    site as deployment settings, not committed.
13. **VAT:** whether Student Trove is a VAT vendor, and its number if so.

**For plan 6 (terms, privacy, the store listing, and switching on)**

14. Read and approve the in-house terms of use and the privacy policy changes.
15. The store listing's wording on what needs a subscription, and the Data safety form.
16. The tax adviser's read, already on the list (VAT registration, how Play and card income are
    booked, how long records are kept).
17. A real card for the one real-money run on each side.

**For plan 7 (watch lists and push), later:** a Firebase project and its `google-services.json`.

## Meeting the quality bar

"Payments are tested end to end, including cancellation and restoring a purchase on a new phone."

**Automated, in CI**

- Server: `PremiumService` against every state and both sources together; each webhook with
  recorded payloads (repeats, out of order, a bad signature, a test-mode event for an ordinary
  account); `checkout` refused for a live subscription and for a non-tester on the tester plan;
  `confirm` with a wrong amount, a failed transaction, and another account's reference; the trial
  rules; the duplicate rule; the daily job; the photo limit by plan; `OpenApiSnapshotTest` and the
  regenerated client.
- App: the offline rules (each of the six, with a fake clock), the group count, the free-map
  change, pausing and un-pausing, as unit tests.
- Playwright tests tagged `@core`: the app's Premium page states the price, renewal and
  cancellation and never mentions the website; a second region opens the upgrade sheet; the
  website's review step shows every item on the checklist and reaches a faked Paystack; a premium
  account sees no buy button on either.

**By hand: Google Play**, with licence testers. Test subscriptions run fast: a month is 5 minutes,
a year 30 minutes, a trial 3 minutes, the grace period 5 minutes, account hold 10 minutes, and a
test subscription ends after six renewals. Google's Play Billing Lab app can force a renewal, a
grace period or a hold.

**By hand: the website**, in Paystack's test mode with its test cards, on plans set to renew
hourly so that a renewal can be watched.

A written checklist, each line run for real against the live server and signed off with the date:

*In the app*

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
14. The RevenueCat webhook switched off for two hours; the daily job puts things right.
15. Monthly to yearly.
16. The 21st photo; the 101st photo.

*On the website*

17. **Buy:** start a trial; the R1 check is returned; no other money moves; premium shows at once.
18. The trial's first charge on day 7 (shortened); the receipt arrives and is on the account page.
19. **Renew:** an hourly test plan renews; `period_end` moves; a receipt each time.
20. **Failed renewal:** a card that declines; `GRACE`; the three emails; the retry; replace the
    card through the emailed link and premium carries on. Then again without fixing it: `EXPIRED`
    after the grace, and the maps' own 7 days.
21. **Cancel** from the account page; premium to the paid-up date; turn renewal back on; cancel
    again and let it end.
22. **Refund**, full: premium ends at once. Part (unused months): renewal stops, the date moves.
23. Close the tab on Paystack's page after paying: the webhook alone grants premium.
24. Tamper: call `confirm` with someone else's reference, and with a reference for a cheaper
    amount. Both refused.
25. The Paystack webhook switched off for two hours; the daily job puts things right.
26. The tester plan: offered to a tester, refused to anyone else.

*Across the two*

27. **Buy on the web, use on the phone:** sign in on the phone; every region downloads; the
    Premium page shows the card subscription, with no link to the website; cancel from the phone.
28. **Buy on the phone, use on the web:** the account page shows the Play subscription and the
    link to Google Play; no buy button; the photo limit is 100 there too.
29. A trial taken on one side is not offered on the other. A card used for one web trial is
    refused a second on another account.
30. Force a double purchase (two devices at once): premium stays on; the web one stops renewing;
    the owner's email arrives; the refund goes through.
31. Delete an account with a web subscription (renewal stops) and one with a Play subscription
    (the warning shows, the email arrives).

**Once with real money, on each side.** On the closed track, with an account that is not a licence
tester, the owner subscribes in the app with a real card, sees the charge, cancels and asks for a
refund. On the website with live keys, the same: a real card, the payout reaching the bank on the
second working day, a cancellation, a refund. At least one tester does each on different hardware.

## Build plans, in order

Before any of it, the owner's set-up above.

1. **The entitlement on the server.** The tables, `PremiumService`, `GET /me/premium`, grants and
   tester codes with their admin page, the daily job's frame, the trial rule. Ships dark: nobody is
   premium, nothing changes for anyone. Written:
   `docs/superpowers/plans/2026-12-24-premium-plan1-server-entitlement.md`. It needs no outside
   account and starts on `origin/main` as it is.
2. **Buying in the app.** The RevenueCat plugin, its webhook and fetch, the app's Premium page,
   purchase, restore, "Manage in Google Play", the day-5 email. Behind a server switch, on for
   testers only.
3. **Buying on the website.** First, an afternoon proving Paystack's behaviour in test mode (the
   points under "Not verified"). Then: plans, checkout, confirm, the webhook with its signature
   check, renewals, our own grace and retries, cancel and resume, the card link, refunds from the
   admin page, receipts, the review step, `/premium` with the seller block, the duplicate rule.
   Behind the same switch.
4. **The offline-region limit.** The free map, groups, the upgrade sheet, the change rule, the
   lapse and pause rules, `ReadyCheck`. The offline rules land here.
5. **Photos by plan and the supporter badge.** After `photos` is on `main`.
6. **Terms of use, the privacy policy, the renewal-notice emails, the store listing and Data
   safety form, and the payment checklist run in full.** The switch is turned on for everyone only
   after this.
7. **Watch lists and push**, under their own design, using the rules here.

Later, each its own design: the iPhone; lifetime.

After plan 1, plans 2 and 3 can run side by side (the app and the website barely touch), and plan
5 beside either. Plan 4 needs plan 1 only, but is best tested once something can be bought. Plans 2
and 3 both need a verified email address on the account, which comes with `security-fixes`.

## Risks

- **Two cashiers, three records.** RevenueCat, Paystack and our tables can disagree. Each webhook
  is followed by a fetch, and the daily job re-checks, so ours follows theirs. The duplicate rule
  covers the one case where both say yes.
- **The app pointing at the website.** A stray link or sentence could cost the Play listing. The
  rule is written down above, and a `@core` test asserts the app's Premium page names no website.
- **Paystack's behaviour is partly unconfirmed** (delaying a first charge, retries, the signature
  scheme). Plan 3 starts by settling these, and each has a fallback that keeps the design.
- **Our own retries on a failed web payment** are code we write and Google gives for free on its
  side. Kept small: two retries and three emails.
- **Google's fees change on 2026-12-31** and South Africa's billing fee is not yet published.
- **The offline limit is only in the app.** A modified app or a hand-fetched file gets round it.
  Accepted, as explained.
- **A wrong "not premium" from our own server** would pause maps for paying hikers. The 7 days,
  the never-during-a-hike rule and nothing being deleted keep that recoverable.
- **The legal reading is not a lawyer's.** The design leans to the generous side wherever the
  reading was unsure (the 7-day refund, unused months back, two renewal notices), so that being
  wrong costs a refund and not a dispute.
- **Tax.** Whether Student Trove must register for VAT and how each income stream is booked are
  the tax adviser's questions.

## Left to the builder

Table, column and endpoint names; the wire shape of `GET /me/premium`; how the cached answer is
stored on the phone; the exact wording of every sheet, line and email, within what is written
here; how the upgrade sheet is shared between its callers; wrapping the RevenueCat plugin behind a
small interface so the website's build never loads it; the tester code's format; how test builds
shorten the 7 and 30 days; whether the R1 card check or a delayed first charge is how Paystack
best saves a card for a trial.

## Open, for the owner

No questions are open. All twelve are answered and recorded under "Decided by the owner".

Two things remain with the owner, neither a design question:

- **A seller's address and telephone number that are not their own** (decision C), needed before
  web sales are switched on, and worth settling before Google Play shows an address too (set-up
  item 2).
- **Lifetime**, after the closed test, as agreed.

## Sources (read 2026-12-24)

**Google Play**

- "Changes to Google Play's service fees" (rollout: EEA, UK, US 2026-06-30; AU, JP 2026-09-30;
  KR, TR, ZA 2026-12-31; rest of world 2027-09-30; 10% on subscriptions plus a billing fee):
  https://support.google.com/googleplay/android-developer/answer/16954621
- Android Developers Blog, 2026-06-24, the service fee and billing fee split:
  https://android-developers.googleblog.com/2026/06/play-expanded-billing.html
- "Service fees": https://support.google.com/googleplay/android-developer/answer/112622
- "Tax rates and value-added tax (VAT)", South Africa:
  https://support.google.com/googleplay/android-developer/answer/138000
- "Payments" policy, sections 2, 4, 8 and 9:
  https://support.google.com/googleplay/android-developer/answer/9858738
- "Understanding Google Play's Payments policy":
  https://support.google.com/googleplay/android-developer/answer/10281818
- "Subscriptions" policy: https://support.google.com/googleplay/android-developer/answer/9900533
- App account deletion requirements:
  https://support.google.com/googleplay/android-developer/answer/13327111
- "Understanding subscriptions" (base plans, offers, eligibility):
  https://support.google.com/googleplay/android-developer/answer/12154973
- "Required information to create a Play Console developer account" (what Google Play displays
  publicly about a developer): https://support.google.com/googleplay/android-developer/answer/13628312
- Supported locations for developer and merchant registration:
  https://support.google.com/googleplay/android-developer/table/3539140
- Subscription lifecycle: https://developer.android.com/google/play/billing/lifecycle/subscriptions
- Testing: https://developer.android.com/google/play/billing/test/setup and
  https://developer.android.com/google/play/billing/test/subscriptions
- Android Developers Blog, 2020-04, reminder emails before a trial ends:
  https://android-developers.googleblog.com/2020/04/building-user-trust-through-more.html

**RevenueCat**

- Pricing: https://www.revenuecat.com/pricing
- Webhooks: https://www.revenuecat.com/docs/integrations/webhooks
- Web overview (billing engines: its own on Stripe, Stripe Billing, Paddle; external purchases in
  beta): https://www.revenuecat.com/docs/web/overview
- Capacitor: https://www.revenuecat.com/docs/getting-started/installation/capacitor and the npm
  registry for `@revenuecat/purchases-capacitor` 15.5.1.

**Paystack**

- Transaction charges, South Africa: https://support.paystack.com/hc/en-us/articles/360009881920
- Compliance requirements for South Africa:
  https://support.paystack.com/hc/en-us/articles/360021063639
- When payouts are made: https://support.paystack.com/hc/en-us/articles/360012149479
- Subscriptions and plans (statuses, the card-update page, intervals, cards only):
  https://support.paystack.com/hc/en-us/articles/360009881520 and
  https://support.paystack.com/hc/en-us/articles/360009881540
- Paystack's published API description (the plan, subscription, enable, disable and card-link
  endpoints; only the first part was read): https://github.com/PaystackOSS/openapi

**South African law and tax**

- Consumer Protection Act 68 of 2008, Government Gazette 32186 of 29 April 2009, sections 5, 14,
  16, 22, 23 and 26:
  https://www.gov.za/sites/default/files/gcis_document/201409/321864670.pdf
- Protection of Personal Information Act 4 of 2013, Government Gazette 37067, sections 14, 18, 21
  and 72:
  https://www.gov.za/sites/default/files/gcis_document/201409/3706726-11act4of2013protectionofpersonalinforcorrect.pdf
- Electronic Communications and Transactions Act 25 of 2002, sections 42 to 44, from the copy at
  https://www.internet.org.za/ect_act.html (the official file,
  https://www.gov.za/sites/default/files/gcis_document/201409/a25-02.pdf, is a scan).
- SARS, Value-Added Tax (15%; thresholds of R2.3 million and R120,000 from 2026-04-01):
  https://www.sars.gov.za/types-of-tax/value-added-tax/
- Prices advertised or quoted must include VAT (section 65 of the VAT Act), as reported by Cliffe
  Dekker Hofmeyr:
  https://www.cliffedekkerhofmeyr.com/en/news/publications/2019/Tax/tax-alert-25-july-Prices-advertised-or-quoted-must-include-VAT.html

## Not verified

**Paystack** (its developer pages refused the fetch; plan 3 begins by proving these in test mode)

- That a transaction started with a plan creates the subscription, and how the account id is
  carried on it.
- That a subscription's first charge can be delayed 7 days, and that a R1 card check can be made
  and refunded. The fallback is in "The trial".
- Whether Paystack retries a failed subscription charge. Its support pages describe none; a
  third-party guide disagrees. The design assumes none.
- Which signature scheme is current. Search results describe an older header keyed with the
  account's secret key and a newer one with a separate signing secret.
- The names of its webhook events, how long it retries a webhook, and its refund interface and
  whether its fee is returned on a refund.
- Whether it gives a stable fingerprint of a card, needed for the one-trial-per-card rule. Without
  it that rule is dropped and the account rule stands alone.
- Its test cards, and that a test plan can renew hourly.
- Where Paystack keeps data.

**Google Play and RevenueCat**

- South Africa's Play billing fee after 2026-12-31: not yet published.
- Whether Google's fee is taken before or after VAT, and so the exact rand amounts.
- Whether Google still emails before a trial ends.
- Whether the app may carry a link to the website's account page for a card subscriber. Google's
  explanation allows links to account management pages that do not lead to another way to pay; the
  design avoids the link.
- Whether RevenueCat's 1% applies to all sales in a month over $2,500 or only the part above.
- RevenueCat's restore-behaviour options by name, and that the app can buy a base plan without
  its trial offer through the plugin.
- Whether a server can cancel a Google subscription for a deleted account, and whether Play allows
  a part refund.

**Law and tax** (a reading of public sources, not advice)

- The ECT Act was read from an unofficial copy of the 2002 text. Later amendments to sections 42
  to 44, if any, were not checked.
- Whether the cooling-off exception for services already begun applies to premium. The design does
  not rely on it.
- Whether a yearly plan is a "fixed-term agreement" under section 14 of the Consumer Protection
  Act, and if so whether renewing for a further year, with cancellation and a refund of unused
  months always open, meets section 14(2)(d). The regulations under the Act were not read.
- Who counts as the supplier, for these Acts, of a subscription bought through Google Play.
- Section 65 of the VAT Act was not read in the Act itself.
- Whether Play income counts towards Student Trove's VAT threshold; whether Student Trove is
  already a vendor; how long tax records must be kept. For the tax adviser.
- The rand value of $2,500.
- Whether the Spoorsny developer account is a personal or an organisation account, and so which
  of Google's two display rules applies; whether Google accepts a virtual-office address as a
  payments profile's legal address; and whether an address once shown stays shown (a forum report
  says it does). The owner's check in set-up item 2 settles the first.
- Whether an address service satisfies the ECT Act's "physical address" and address for legal
  documents. The design assumes it does if documents sent there reach the owner.
