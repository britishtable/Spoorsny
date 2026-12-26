# Premium, plan 2: buying in the Android app — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A signed-in hiker can see what Premium is, start a free week or subscribe through Google Play, restore, switch from monthly to yearly, and find where to cancel, all in the Android app. The server learns of it from RevenueCat and stays the only one who says who is premium. With no keys set, which is how this is merged, the app and the server behave exactly as before.

**Architecture:** On the server a small `RevenueCat` interface (one HTTP client, one fake) feeds a `RevenueCatCashier`, the Google Play side of plan 1's `Cashier`. Two ways lead to it: `POST /me/premium/refresh`, which the app calls after a purchase, and `POST /billing/revenuecat`, the webhook, which is only ever a nudge to ask again. In the app a small `Store` interface hides the RevenueCat plugin, which is imported only in the Android build and only when its key was built in. The page `/premium` exists in the Android build alone.

**Base:** `origin/main` at `383af0e6` (migrations up to V29). **No migration is needed.**

**Spec:** `docs/superpowers/specs/2026-12-24-premium-design.md` (plan 2 of "Build plans, in order"; sections "The Google Play side", "What the Android app may say about the website", "The server", "The trial", "The Premium page", "Privacy policy").

**Tech Stack:** as plan 1, plus `@revenuecat/purchases-capacitor` 15.5 (peer dependency `@capacitor/core >= 8.0.0`; the app is on 8.6).

## Builder's calls, for the owner to check

1. **RevenueCat's REST API version 1, not 2.** Version 2 needs the project's id on every call: a fourth value to hand over. Version 1 answers everything needed with the three the design names. *If wrong: one class is rewritten.*
2. **Which build shows what.** The Premium page, its row in Settings and its link on the Account page exist only in an Android build made with RevenueCat's public key, and only for someone signed in of whom the server says that they may buy or already have something. Signed out, nothing is shown: no answer the server gives without a sign-in says whether Premium is on sale. Plan 6 should show the row to everyone at launch. *If wrong: a row is shown or hidden.*
3. **An order's renewals are one subscription.** Google numbers renewals `GPA.1234-…..0`, `..1`; the part before `..` is the reference kept. *If wrong: each renewal would make a new row, and the old one would read as ended.*
4. **A renewal nobody has reported yet.** RevenueCat describes a gap of minutes to hours before Google reports a renewal, and warns against taking anything away in it. A subscription in `ACTIVE` or `TRIAL` that was to renew goes on giving premium for 48 hours past its date, and the server asks RevenueCat about it each hour of that. After it, premium is off but no second purchase is offered; after three days it counts as ended. *If wrong: someone who did not renew has up to two days of premium too many.* (Changed after review: at first it gave no premium in the gap.)
5. **On hold is worked out:** past its date, a payment problem recorded, not cancelled by the hiker, within 60 days. Version 1 of the API has no field for it. *If wrong: the page says "ended" where it should say "fix your payment", or the reverse. The checklist's line 6 tests it.*
6. **`canBuy` keeps its meaning** and two fields are added: `playAvailable` (this server is connected to RevenueCat) and `testerPrice` (the design's rule on who is offered R299). Older apps ignore both.
7. **The tester price lapses as the design says:** 60 days after a tester plan ends; for one who never took it, at a date the owner sets (`KAAPSPOOR_PREMIUM_TESTER_OFFER_UNTIL`, 30 days after launch). Unset, it stays open.
8. **The app asks for a confirmed email address before it sells.** The server cannot refuse a sale Google has made, so a purchase by an unconfirmed account that slips through is honoured.
9. **Monthly to yearly uses `WITHOUT_PRORATION`:** the year starts now and is charged when the paid month ends. Google allows only this or an immediate full charge between plans of one subscription. *If wrong: one constant.*
10. **The day-5 email names no amount.** The server does not know Google's price for that hiker, and a wrong figure in a charge reminder is worse than none. It says the price is the one shown when they subscribed, and links to Google Play. The design's sample wording has "R399".
11. **Sent-once is recorded in `billing_event`** (type `TRIAL_REMINDER`), and so is an account deletion that RevenueCat has not yet been told of (type `ACCOUNT_DELETED`, removed when it is done). Neither needs a migration. *If wrong: a table of its own.*
12. **Deleting an account cancels its Google Play subscriptions**, which RevenueCat's API allows, then removes the customer at RevenueCat so that a new Spoorsny account can take the Google account's subscription over. RevenueCat is asked what there is, since a report may never have reached us, and each is cancelled by the order number it gives, the renewal's ending included. If it cannot be asked, or the cancelling fails, the owner is emailed, a hiker we know to be subscribed is told to cancel it themselves, and the server tries again each day. The owner is told once of each order that can't be cancelled, whichever try finds it, and once more when a deletion has been stuck for 7 days. The delete step still warns. If the store was opened since the app started, the app then logs out of RevenueCat, so that the SDK doesn't recreate the deleted customer. That leaves RevenueCat a record under a new random id, which the privacy page says; the plugin can't close the SDK.
13. **`launchMode` stays `singleTask`.** RevenueCat asks for `standard` or `singleTop`: with `singleTask`, a hiker who leaves for their bank's app and comes back by the home-screen icon finds Google's sheet closed. But `singleTop` would let a GPX file opened from another app start a second copy of the app, beside one that is recording. Instead, a purchase that was begun is remembered and checked at the next start. *If wrong: some bank-app purchases have to be tried twice. It is on the checklist.*
14. **RevenueCat is told as little as the plugin allows:** the account's UUID; device identifiers off (`MANUAL_ONLY`); its own pop-ups off.
15. **"What you get" is honest about today.** No premium feature is wired in yet: the region limit is plan 4, photos and the badge plan 5. Each line in the list has a `ready` mark, all off now. Until one is on, the page says the extras are still being built. **So the server's mode must not go to `ON` before plans 4 and 5.**
16. **"Terms" is not linked**, because the page does not exist until plan 6. Privacy is. *If wrong: it must be added before launch, and is on plan 6's list.*
17. **`periodEnd` is a field of its own** in the premium answer. `until` is the end of everything that gives premium, so a tester with free Premium who also subscribed was shown the wrong day for the charge. *If wrong: one field too many.*
18. **The notice about a first charge or a failed payment is never shown on the map, on a hike or on the Premium page.** *If wrong: it is seen later than it might be; the email does not depend on it.*
19. **The warning when deleting an account shows on the website too** to someone with a Google Play subscription. It sells nothing and it is true there. *If wrong: one condition.*
20. **After a purchase that is waiting for its payment, the page's button is off**, so that it is not sold twice. *If wrong: the hiker opens the page again to retry.*
21. **What happens by the clock is remembered in memory** (`Upcoming`), so that the database, which has a limit on its waking hours, is asked once a day, hourly only while a renewal is unreported, and at most every six hours for reminders. A reminder goes out between 48 and 55 hours before the charge, never later unless the server or the mail service is down. *If wrong: with two servers at once each would do the rounds, which does no harm.*

## Global Constraints

- No key, secret, project id or address in the repository. Unset is the default for all of them.
- With any of the values missing, both endpoints answer 404 "not available", and the app shows nothing.
- `PremiumService` stays the only place that decides who is premium. The app never reads RevenueCat's own entitlements.
- RevenueCat gets the account's UUID and never a name or address. A GET for an unknown customer creates one there, so the server asks only about accounts that exist and are not deleted.
- The Android app never says that Premium can be bought, or costs anything, anywhere else.
- Prices on screen come from Google through the plugin. No rand amount is written in the app or the server.
- The website's build contains neither the plugin nor the page.
- Colours from the app's tokens. The API contract is refreshed by its test, then `npm run gen:api`.

## Outside facts, and where they were read (2026-12-26)

| Fact | Page |
|---|---|
| `GET /v1/subscribers/{id}`, bearer secret key, 200 or 201 (created) | https://www.revenuecat.com/docs/api-v1/customers |
| The answer's fields (`subscriptions`, `product_plan_identifier`, `grace_period_expires_date`, `unsubscribe_detected_at`, `billing_issues_detected_at`, `refunded_at`, `is_sandbox`, `store_transaction_id`) | https://www.revenuecat.com/docs/api-v1/customer-info-model |
| Cancel a Google subscription; it stays valid to its end | https://www.revenuecat.com/docs/api-v1/transactions |
| Delete a customer | https://www.revenuecat.com/docs/api-v1/customers |
| Webhook header, 60 seconds, five retries, repeats, "call GET /subscribers" | https://www.revenuecat.com/docs/integrations/webhooks |
| Event fields; `TRANSFER` has only `transferred_from` and `transferred_to`; plans of one product share an entry | https://www.revenuecat.com/docs/integrations/webhooks/event-types-and-fields |
| The gap at renewal | https://www.revenuecat.com/docs/customers/google-play-renewal-extensions |
| "Keep with original App User ID" | https://www.revenuecat.com/docs/projects/restore-behavior |
| Installing the plugin; `launchMode` | https://www.revenuecat.com/docs/getting-started/installation/capacitor |
| Product ids `subscription:base-plan`, offers as subscription options | https://www.revenuecat.com/docs/subscription-guidance/subscription-offers/google-play-offers |
| Changing plan | https://www.revenuecat.com/docs/subscription-guidance/managing-subscriptions |
| Modes allowed within one subscription; the link to Google Play's subscription page | https://developer.android.com/google/play/billing/subscriptions |

Settled from the design's "Not verified": the plugin can buy a base plan without its trial (choose the option whose `isBasePlan` is true); the restore option's name; a server can cancel a Google subscription.

## Review Focus

1. **A webhook that arrives while we cannot ask RevenueCat.** The event must not stay marked as seen, or the retry is thrown away. Task 3.
2. **The webhook's `Authorization` header is not a JWT.** The bearer filter must not see it. Task 3.
3. **An event naming nobody we know, or someone deleted.** Answered 200, and RevenueCat is not asked. Task 3.
4. **Signing out and in as someone else on one phone.** The next purchase must carry the new account's id. Task 6.
5. **The website's bundle.** No plugin, no page, no wording. Tasks 6 and 9.

---

### Task 1: RevenueCat's answer, read and turned into snapshots

**Files:** Create `server/src/main/java/za/kaapspoor/server/premium/revenuecat/`: `RevenueCat.java`, `RevenueCatProperties.java`, `RevenueCatClient.java`, `RevenueCatCashier.java`; `premium/CashierUnavailableException.java`. Test: `RevenueCatClientTest`, `RevenueCatCashierTest`, `FakeRevenueCat`.

**Interfaces:**
- `RevenueCat`: `List<Subscription> subscriptions(UUID)`, `void cancel(UUID, String transaction)`, `void forget(UUID)`. All throw `CashierUnavailableException`.
- `RevenueCatProperties` (`kaapspoor.premium.revenuecat`): `apiKey`, `webhookSecret`, `baseUrl`; `configured()` is true with both values set.
- `RevenueCatCashier implements Cashier`, source `PLAY`, a bean only when the key's property is set, so the tests' fake cashier does not meet it.

**State table** (first match wins): `refunded_at` → `REVOKED`; grace date ahead → `GRACE`; not past its date: cancelled → `CANCELLED`, trial → `TRIAL`, else `ACTIVE`; past its date: payment problem, not cancelled, within 60 days → `ON_HOLD`; will resume from a pause → `ON_HOLD`; not cancelled, no problem, within 3 days → `ACTIVE`; else `EXPIRED`. Skipped: any store but `play_store`, any product but `premium`. An unknown plan throws, so the rows stay as they were.

- [ ] Client test against `MockRestServiceServer`: the address and header; 200; 201; 401, 500, a broken body and no connection all become `CashierUnavailableException`; cancel; delete, where 404 is success
- [ ] Cashier test: one per row of the table, and the edges
- [ ] Implement

### Task 2: `POST /me/premium/refresh`, and the two new fields

**Files:** Modify `SubscriptionSync` (`ask` reports whether everything was given to this account; a reference held by a deleted account moves), `PremiumController`, `PremiumService`, `PremiumDtos`, `PremiumProperties`, `RateLimits`, `SubscriptionCheck` (skips deleted accounts). Test: `PremiumRefreshApiTest`, and additions to `SubscriptionSyncTest`, `SubscriptionCheckTest`, `PremiumServiceTest`.

**Answers:** 200 the same shape as `GET /me/premium`; 401; 404 when off or not configured; 409 when the subscription is another account's, with the design's sentence; 429 past 20 in 10 minutes; 503 when RevenueCat does not answer.

- [ ] Tests, then implement

### Task 3: The webhook

**Files:** Create `premium/revenuecat/RevenueCatWebhook.java`. Modify `SecurityConfig` (public path; no bearer reading), `BillingEvents` (`forget`). Test: `RevenueCatWebhookTest`.

**Behaviour:** 404 not configured; 401 wrong or missing secret (compared in constant time); 400 not an event; 200 for a repeat, a `TEST`, or nobody we know; otherwise every named account that exists is asked about, both sides of a `TRANSFER`; 503 with the event forgotten if asking fails. Left out of the OpenAPI contract: the app never calls it.

- [ ] Tests, then implement

### Task 4: The reminder before the first charge

**Files:** Create `premium/TrialReminder.java`. Test: `TrialReminderTest`.

At most every six hours, and after each refresh: a Play trial that will renew, ends within 55 hours, and has not been reminded. The date is written in South African time.

- [ ] Tests (once only; not when cancelled; not with the mode off; a failed send is tried again), then implement

### Task 5: Deleting an account that has a subscription

**Files:** Create `premium/PlayFarewell.java`. Modify `AccountDeletionService`. Test: `PlayFarewellTest`.

- [ ] Tests: cancelled and removed at RevenueCat after the commit; the email, both wordings; the owner's email on failure; nothing at all for an account with no live Play subscription; a refused deletion does nothing
- [ ] Implement; refresh `server/openapi.json`; `npm run gen:api`

### Task 6: The store behind a small interface

**Files:** Create `app/src/lib/premium/store.ts` (types, `BUYING`, choosing an option, `PLAY_SUBSCRIPTIONS`), `app/src/lib/native/play-store.ts` (the only file that imports the plugin), `app/src/lib/premium/buy.ts` (buy, restore, switch, and the purchase that was begun). Modify `vite` types, `scripts/build-native.mjs` (refuses a secret key), `.gitignore`. Tests beside each.

**Interfaces:**
```ts
export interface Store {
  connect(userId: string): Promise<void>;          // configure, or log in as someone else; never log out
  plans(): Promise<StorePlan[]>;
  buy(plan: StorePlan, opts: { trial: boolean; from?: string }): Promise<BuyResult>;
  restore(): Promise<BuyResult>;
}
export type BuyResult = 'done' | 'cancelled' | 'pending' | 'elsewhere' | 'offline' | 'failed';
```

- [ ] Tests with a fake plugin, then implement

### Task 7: The Premium page, and the ways to it

**Files:** Create `app/src/routes/premium/+page.ts` (the Android build only, like `/draw`), `+page.svelte`, `app/src/lib/premium/words.ts`. Modify the Settings and Account pages. Tests beside each.

- [ ] One test for each state: signed out, unconfirmed address, loading, no signal, with and without a trial, tester, trial, active, cancelled, grace, on hold, ended, paid by card, given for free
- [ ] A test that no state names the website, its price or a card payment page

### Task 8: The one notice, and the warning when deleting

**Files:** Create `app/src/lib/components/PremiumNotice.svelte`. Modify `+layout.svelte`, the Account page.

Shown once per event, never on the map, while a hike is recorded, or on the page that already says it: the free week ends within two days; a payment failed.

### Task 9: Android, the site, privacy, and the owner's steps

- [ ] `cap sync android`; look at the merged manifest; compile
- [ ] `e2e/premium.spec.ts`, `@core`: the site shows no buying in Settings, on the Account page or at `/premium`
- [ ] The privacy policy, its test and its date
- [ ] `docs/premium-setup-play.md`; `server/README.md`; `application.yml`; `fly.toml`'s comment
- [ ] Everything under "Verify" in CLAUDE.md's rules

## Not in this plan

The website's sales and its Premium page (3), the offline-region limit and upgrade sheets (4), photo limits and the badge with its switch (5), terms, store listing and Data safety form (6). For a card subscriber the app says how it is paid; "Cancel renewal" and "Email me a link" need plan 3's endpoints.
