# Premium, plan 1: the entitlement on the server — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The server can say whether an account is premium, from a paid subscription on either side or from a grant; the owner can give premium by hand and hand out tester codes; and the app can ask and remember the answer. Nothing is sold yet, and with the setting at its default nothing changes for anyone.

**Architecture:** Subscriptions, grants, tester codes and a log of billing events are plain server tables. One `PremiumService` answers "is this account premium" for every later plan. The two cashiers (RevenueCat for Google Play, Paystack for the website) sit behind one small interface, `Cashier`, which this plan defines and fakes; plans 2 and 3 write the real ones. A `SubscriptionSync` turns whatever a cashier reports into rows, and a daily job re-asks. The app gets a typed reader for `GET /me/premium` that keeps the last answer, a page at `/t` for tester codes, and a section on the admin page.

**Base:** `origin/main` as it is on 2026-12-24 (migrations up to V17). **It does not need release 2** (`security-fixes`, `photos`): the entitlement stands alone. The photo limit by plan is its own later plan (plan 5 of the design), which does need `photos`. No RevenueCat, Google Play or Paystack account is needed to build or test any task here.

**Builder's calls, for the owner to check:**
- **The setting has three positions**, `kaapspoor.premium.mode`: `OFF` (the default: nobody is premium, whatever the tables say), `TESTERS` (entitlements count; only closed testers and admins may buy, once buying exists) and `ON`. The design's "behind a switch, on for testers only" needs the middle one.
- **The tester link is `https://spoorsny.app/t#c=<code>`**, not `/t/<code>`: the website is static files, as with the friends invite link.
- **Tester codes are kept readable**, not hashed. They are not secrets worth the trouble: each has a cap and an expiry, and the owner needs to read them back to send them.
- **A grant never shows the supporter badge and never marks a trial as used.** Only a cashier's report of a trial sets `trial_used_at`.
- **Two tables from the design wait for plan 3**, which is the only plan that writes them: `payment` and `trial_card`.
- **The free-map columns are added here but nothing writes them yet.** Plan 4 does. Adding them now saves that plan a migration.
- **When two live subscriptions are found on one account, this plan only records it** (a `duplicate` mark and an email to the owner). Stopping the web one's renewal is plan 3's, since only it can talk to Paystack.

**Tech Stack:** Spring Boot 3 + Flyway + Postgres, JdbcTemplate with named parameters; SvelteKit + openapi-fetch; Vitest; Playwright; Testcontainers.

**Spec:** `docs/superpowers/specs/2026-12-24-premium-design.md` (approved 2026-12-24; plan 1 of its "Build plans, in order"; sections "The server", "Closed testers", "What the app does with no signal").

## Global Constraints

- **The migration's number is assigned at merge time.** Release 2 will take V18 to V22, and four social plans written on 2026-12-24 claim V23 to V26 (`docs/superpowers/plans/2026-12-24-accounts-friends-photos-remaining-index.md` on branch `social-plans`). This plan writes its file as `V<NN>__premium.sql`. Task 1, Step 0 fixes `<NN>` against `origin/main`. **Now `V28__premium.sql`** (renumbered 2026-12-25: `origin/main` and the live database stand at V27, the profile picture). It must be rechecked against `origin/main` when this is merged. Before merging, look again: if `origin/main` has since gained a migration with that number or a higher one, rename the file to one above the highest, and change nothing else. Flyway refuses a lower number after a higher one has run.
- **`PremiumService` is the only place that decides.** No controller, job or query works out premium for itself.
- **Mode `OFF` wins over everything:** with it, `isPremium` is false for every account and `GET /me/premium` says so, even for an account with a grant.
- **Nothing a client sends is believed.** No endpoint in this plan lets an account make itself premium; only an admin's grant, a tester code, or a cashier's report can.
- **A sandbox (test) subscription counts only for an `ADMIN` account or one with a live `TESTER` grant.**
- **The app's cached answer follows the design's rules 1 and 2:** a fresh answer always wins; with no answer, premium that was renewing lasts up to 30 days past `until`, premium that was not renewing lasts to `until`. Signed out is always free.
- No real key, address or telephone number goes into the repository. Keys are deployment config (`KAAPSPOOR_*`), unset by default.
- After the API changes, refresh `server/openapi.json` and run `npm run gen:api` in `app/` (Task 7). CI fails otherwise.
- Never add `Co-Authored-By: Claude` to commits. Pushing `main` deploys the site and the server: ask the owner first.
- Server tests: `./mvnw test -Dtest=<Class>` from `server/` (Docker Desktop running, `JAVA_HOME` at JDK 21). App tests: `npm test -- <file>` and `npm run check` from `app/`.

## Review Focus

1. **The clock's edges.** A subscription is premium up to and including the instant of `period_end`, never after; a grant likewise at `ends_at`; a `CANCELLED` one lasts to `period_end` and not a second longer. Tests in Task 1.
2. **Reports arriving twice, late or out of order.** The same event id twice changes nothing the second time; an older snapshot applied after a newer one is what the cashier says now, because the sync always writes the cashier's current answer, never the event's. Tests in Task 3.
3. **A test card on a stranger's account.** A `SANDBOX` row never makes an ordinary account premium, in any mode. Tests in Tasks 1 and 3.
4. **A tester code in the wrong state.** Used twice by one account, used past its cap by two people at the same moment, used after its expiry, used while the mode is `OFF`. Tests in Task 6.
5. **The app with no signal.** The cached answer outlives a restart, is never shared between two accounts on one phone, and never turns a free account premium. Tests in Task 8.

---

### Task 1: Tables, the setting, and the one rule

**Files:**
- Create: `server/src/main/resources/db/migration/V28__premium.sql`
- Create: `server/src/main/java/za/kaapspoor/server/premium/PremiumProperties.java`, `PremiumMode.java`, `Source.java`, `Plan.java`, `SubState.java`, `PremiumService.java`, `Entitlement.java`
- Modify: `server/src/main/resources/application.yml` (a commented `premium:` block with the defaults)
- Modify: `server/src/test/java/za/kaapspoor/server/TestData.java` (wipe the new tables before `app_user`)
- Test: `server/src/test/java/za/kaapspoor/server/premium/PremiumServiceTest.java`

**Interfaces:**
- Migration:
  ```sql
  alter table app_user
      add column founding_tester boolean not null default false,
      add column trial_used_at timestamptz,
      add column free_region_group text,
      add column free_region_chosen_at timestamptz,
      add column show_supporter_badge boolean not null default true;
  create table subscription (
      id uuid primary key,
      user_id uuid not null references app_user (id),
      source text not null check (source in ('PLAY','WEB')),
      reference text not null,
      plan text not null check (plan in ('MONTHLY','YEARLY','YEARLY_TESTER')),
      state text not null check (state in ('TRIAL','ACTIVE','CANCELLED','GRACE','ON_HOLD','EXPIRED','REVOKED')),
      period_end timestamptz not null,
      will_renew boolean not null,
      trial boolean not null default false,
      grace_ends_at timestamptz,
      sandbox boolean not null default false,
      duplicate boolean not null default false,
      started_at timestamptz not null,
      updated_at timestamptz not null,
      checked_at timestamptz not null,
      unique (source, reference));
  create index subscription_user_idx on subscription (user_id);
  create index subscription_period_end_idx on subscription (period_end);
  create table premium_grant (
      id uuid primary key,
      user_id uuid not null references app_user (id),
      reason text not null check (reason in ('TESTER','SUPPORT','OWNER')),
      ends_at timestamptz,
      note text not null default '',
      granted_by uuid references app_user (id),
      created_at timestamptz not null,
      revoked_at timestamptz);
  create index premium_grant_user_idx on premium_grant (user_id);
  create table billing_event (
      source text not null check (source in ('PLAY','WEB')),
      event_id text not null,
      type text not null,
      user_id uuid references app_user (id),
      received_at timestamptz not null,
      primary key (source, event_id));
  create table tester_code (
      code text primary key,
      label text not null,
      max_uses int not null check (max_uses > 0),
      expires_at timestamptz not null,
      grant_ends_at timestamptz not null,
      created_by uuid references app_user (id),
      created_at timestamptz not null);
  create table tester_code_use (
      code text not null references tester_code (code),
      user_id uuid not null references app_user (id),
      used_at timestamptz not null,
      primary key (code, user_id));
  ```
- `@ConfigurationProperties("kaapspoor.premium")`:
  ```java
  public record PremiumProperties(
          @DefaultValue("OFF") PremiumMode mode,
          @DefaultValue("20") int freePhotosPerHike, @DefaultValue("100") int premiumPhotosPerHike,
          @DefaultValue("500000000") long freePhotoBytes, @DefaultValue("5000000000") long premiumPhotoBytes) {}
  public enum PremiumMode { OFF, TESTERS, ON }
  ```
- Produces (`@Service`, JdbcTemplate, `Clock`):
  ```java
  public record Entitlement(
          boolean premium, Instant until,          // until is null when not premium, or for a grant with no end
          SubState state, Plan plan, Source source, // null when premium comes from a grant, or there is none
          boolean willRenew, boolean trial, Instant graceEndsAt,
          boolean paid) {}                         // true only for a subscription past its trial: the badge's rule
  public class PremiumService {
      public boolean isPremium(UUID userId);
      public Entitlement entitlement(UUID userId);
      /** True while any counting subscription is in TRIAL, ACTIVE, CANCELLED (before period_end), GRACE or ON_HOLD. */
      public boolean hasLiveSubscription(UUID userId);
      public PremiumMode mode();
  }
  ```
- The rule: mode not `OFF`, and either a subscription whose state is `TRIAL`, `ACTIVE`, `GRACE`, or `CANCELLED`, with `now <= period_end` (for `GRACE`: `now <= grace_ends_at` when it is set), and which counts (not `sandbox`, or the account is `ADMIN` or has a live `TESTER` grant); or a grant with `revoked_at` null and `ends_at` null or `now <= ends_at`. When several apply, `entitlement` reports the subscription with the latest `period_end`, and `until` is the latest end of all of them (null if an open grant applies).

- [ ] **Step 0: Fix the migration number.** `git fetch origin`, then `git ls-tree --name-only origin/main server/src/main/resources/db/migration/`. `<NN>` is one more than the highest number there. Write it into the file name and into this plan's file list in the same commit as Task 1.
- [ ] **Step 1: Write failing tests** (`@SpringBootTest` with `TestcontainersConfig` and `TestClockConfig`, mode set to `ON` by `@TestPropertySource` unless the test says otherwise; rows inserted by jdbc):
  - `nobodyIsPremiumWithNoRows`.
  - `eachStateGivesWhatTheTableSays`: one parameterised test over the seven states; `TRIAL`, `ACTIVE`, `GRACE`, `CANCELLED` true, the rest false.
  - `premiumLastsToThePeriodEndAndNotPast`: true at `period_end`, false one second later; the same for a grant's `ends_at`.
  - `graceEndsAtItsOwnDate`.
  - `aGrantWithNoEndIsPremiumWithNoUntil`; `aRevokedGrantIsNot`.
  - `sandboxCountsOnlyForAdminsAndTesters`: an ordinary account false; the same row true after the role is `ADMIN`; true with a live `TESTER` grant and reported as the subscription, not the grant.
  - `theLaterOfTwoWins`: a `PLAY` and a `WEB` row; `entitlement` names the later one and `until` is its date.
  - `paidIsFalseInATrialAndForAGrant`, `paidIsTrueOnceActive`.
  - `hasLiveSubscriptionIncludesOnHoldButNotExpired`.
  - `modeOffBeatsEverything` (`@TestPropertySource` `OFF`): a grant and an `ACTIVE` row, `isPremium` false.
- [ ] **Step 2:** Run `./mvnw test -Dtest=PremiumServiceTest` and expect FAIL.
- [ ] **Step 3:** Implement. Register `PremiumProperties` with `@EnableConfigurationProperties` on `PremiumService`, as `MetClient` does for its own.
- [ ] **Step 4:** Run the test and expect PASS, then `./mvnw verify` and expect PASS (no API change yet).
- [ ] **Step 5:** Commit: `Premium tables, the setting that keeps it off, and the one rule for who is premium`.

### Task 2: `GET /me/premium`

**Files:**
- Create: `server/src/main/java/za/kaapspoor/server/premium/PremiumController.java`, `PremiumDtos.java`, `PremiumOpenApi.java`
- Test: `server/src/test/java/za/kaapspoor/server/premium/PremiumApiTest.java`

**Interfaces:**
- `GET /api/v1/me/premium`, signed-in only (401 otherwise; a deleted account 401, as `/me`):
  ```java
  public record Limits(int photosPerHike, long photoBytes) {}
  public record PremiumResponse(
          @Schema(requiredMode = REQUIRED) boolean premium,
          Instant until, SubState state, Plan plan, Source source,
          @Schema(requiredMode = REQUIRED) boolean willRenew,
          @Schema(requiredMode = REQUIRED) boolean trial,
          Instant graceEndsAt,
          @Schema(requiredMode = REQUIRED) boolean canBuy,
          @Schema(requiredMode = REQUIRED) boolean foundingTester,
          @Schema(requiredMode = REQUIRED) boolean trialAvailable,
          String freeRegionGroup, Instant freeRegionChangeFrom,
          @Schema(requiredMode = REQUIRED) Limits limits,
          @Schema(requiredMode = REQUIRED) Instant asOf) {}
  ```
- `canBuy`: mode `ON`, or mode `TESTERS` and the account is a founding tester or an admin; and in both cases `hasLiveSubscription` is false. Always false in `OFF`.
- `trialAvailable`: `trial_used_at` is null.
- `freeRegionChangeFrom`: `free_region_chosen_at` plus 30 days, or null.
- `limits`: the premium pair when premium, else the free pair.
- `asOf`: the server's clock, so the phone need not trust its own.

- [ ] **Step 1: Write failing tests** (accounts made through `/auth/register`; rows by jdbc):
  - `signedOutIs401`.
  - `aNewAccountIsFreeWithFreeLimits`: `premium` false, `until` absent, `limits` 20 and 500000000, `trialAvailable` true.
  - `aSubscriberSeesTheirPlan`: an `ACTIVE` `YEARLY` `WEB` row gives `premium`, `plan`, `source`, `until`, `willRenew`, and limits 100 and 5000000000.
  - `canBuyIsFalseWithALiveSubscription`, including `ON_HOLD`, and true again once `EXPIRED`.
  - `canBuyFollowsTheMode`: `TESTERS` true for a founding tester, false for anyone else; `ON` true for both.
  - `trialAvailableGoesFalseOnceUsed`.
  - `freeRegionChangeFromIsThirtyDaysOn`.
  - `modeOffSaysFreeAndCannotBuy` (in a nested class with `OFF`), for an account that has a grant.
  - `oneAccountNeverSeesAnothers`.
- [ ] **Step 2:** Run `./mvnw test -Dtest=PremiumApiTest` and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the test and expect PASS.
- [ ] **Step 5:** Commit: `An account can ask whether it has Premium`.

### Task 3: What a cashier reports becomes rows

**Files:**
- Create: `server/src/main/java/za/kaapspoor/server/premium/Cashier.java`, `SubscriptionSnapshot.java`, `SubscriptionSync.java`, `BillingEvents.java`
- Create: `server/src/test/java/za/kaapspoor/server/premium/FakeCashier.java`
- Test: `server/src/test/java/za/kaapspoor/server/premium/SubscriptionSyncTest.java`

**Interfaces:**
- Produces, for plans 2 and 3 to implement and call:
  ```java
  public record SubscriptionSnapshot(
          String reference, Plan plan, SubState state, Instant periodEnd, boolean willRenew,
          boolean trial, Instant graceEndsAt, boolean sandbox, Instant startedAt) {}
  /** One side's till. Plan 2 writes the RevenueCat one, plan 3 the Paystack one. */
  public interface Cashier {
      Source source();
      /** False until its keys are set: then nothing is asked of it. */
      boolean configured();
      /** Every subscription this cashier holds for the account, as it stands now. Throws when it cannot be reached. */
      List<SubscriptionSnapshot> fetch(UUID userId);
  }
  @Service public class SubscriptionSync {
      /** Asks that cashier and writes what it says. Returns the account's entitlement afterwards. */
      public Entitlement refresh(UUID userId, Source source);
      /** Writes the given snapshots for the account as that source's whole truth. For tests and for refresh. */
      public void apply(UUID userId, Source source, List<SubscriptionSnapshot> now);
  }
  @Component public class BillingEvents {
      /** True the first time an event id is seen for that source; false on a repeat. One insert, no read first. */
      public boolean firstSight(Source source, String eventId, String type, UUID userId);
  }
  ```
- `apply`, in one transaction with the account's `app_user` row locked `for update`:
  - upserts each snapshot by `(source, reference)`, setting `updated_at` only when something changed and `checked_at` always;
  - a row of that account and source that the cashier no longer reports, and that is not already `EXPIRED` or `REVOKED`, becomes `EXPIRED` with `will_renew` false;
  - a snapshot whose `reference` already belongs to **another** account is not written, and is logged at WARN with both ids (plan 2 decides what the hiker is told);
  - a snapshot with `trial` true sets `app_user.trial_used_at` if it is null;
  - afterwards, if the account has a live subscription from each source, both rows get `duplicate = true` and one email goes to `kaapspoor.moderation.report-to` through the `Mailer` ("Two subscriptions on one account", with the account id and both references). The mark is cleared when only one is live. The email is sent once per pair, when the mark is first set.
- `refresh` with a cashier that is not configured writes nothing and returns the entitlement as it stands. With no `Cashier` bean for that source, the same.
- `FakeCashier` (test source set): settable `configured`, a map of account to snapshots, a switch to throw, and a count of calls. Registered in tests with `@Import`; there are **no** `Cashier` beans in the main source set after this plan.

- [ ] **Step 1: Write failing tests** (a `FakeCashier` for each source):
  - `aNewSnapshotBecomesARow`, `theSameSnapshotTwiceChangesNothingButCheckedAt`.
  - `aChangedSnapshotUpdatesTheRow`: `ACTIVE` to `CANCELLED`, `will_renew` false, `updated_at` moves.
  - `anOlderEventAfterANewerOneStillWritesTheCashiersAnswer`: apply B then call `refresh` as if for A's event; the row is what the cashier says now.
  - `aSubscriptionTheCashierForgetsExpires`, `anExpiredRowIsLeftAlone`.
  - `anotherAccountsReferenceIsNotTaken`: account 2 applying account 1's reference leaves the row with account 1 and account 2 free.
  - `aTrialMarksTheAccountOnce`: `trial_used_at` set on the first, unchanged on a later trial snapshot.
  - `sandboxIsStoredAndStillDoesNotCount` for an ordinary account.
  - `twoLiveOnesAreMarkedAndTheOwnerIsToldOnce`: one email after the second arrives, none on a re-apply; the mark clears when one expires.
  - `anUnconfiguredCashierIsNeverAsked` (call count 0); `aCashierThatThrowsLeavesRowsAsTheyWere` and the exception reaches the caller.
  - `BillingEvents`: `firstSightIsTrueOnceThenFalse`, and from two threads at once exactly one true.
- [ ] **Step 2:** Run `./mvnw test -Dtest=SubscriptionSyncTest` and expect FAIL.
- [ ] **Step 3:** Implement. `SubscriptionSync` takes `List<Cashier>` so that it starts with none.
- [ ] **Step 4:** Run the test and expect PASS.
- [ ] **Step 5:** Commit: `What a cashier reports becomes the account's subscription rows`.

### Task 4: The daily check

**Files:**
- Create: `server/src/main/java/za/kaapspoor/server/premium/SubscriptionCheck.java`
- Test: `server/src/test/java/za/kaapspoor/server/premium/SubscriptionCheckTest.java`

**Interfaces:**
- `@Scheduled(initialDelay = 15 min, fixedDelay = 24 h)`, as `MediaSweep` is. Does nothing in mode `OFF`.
- `int runOnce()`: for every subscription in `TRIAL`, `ACTIVE`, `CANCELLED`, `GRACE` or `ON_HOLD` whose `period_end` (or `grace_ends_at`, when set) is more than 24 hours past and whose `checked_at` is older than 20 hours, call `SubscriptionSync.refresh(userId, source)` once per account and source. One account's failure is logged and does not stop the rest. At most 500 a run, oldest `checked_at` first. Returns how many it refreshed.
- A row whose cashier is not configured is skipped and its `checked_at` left alone.

- [ ] **Step 1: Write failing tests** (`FakeCashier`s, `MutableClock`):
  - `aSubscriptionADayPastItsEndIsAskedAbout`, and the cashier's "expired" answer lands.
  - `oneStillInsideItsPeriodIsNotAsked`.
  - `oneAskedAboutTwoHoursAgoIsNotAskedAgain`.
  - `oneAccountFailingDoesNotStopTheNext`.
  - `twoRowsOfOneAccountAndSourceMakeOneCall`.
  - `nothingRunsWhenTheModeIsOff`.
- [ ] **Step 2:** Run `./mvnw test -Dtest=SubscriptionCheckTest` and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the test and expect PASS.
- [ ] **Step 5:** Commit: `A daily check asks the cashier again about any subscription past its date`.

### Task 5: Premium given by hand

**Files:**
- Create: `server/src/main/java/za/kaapspoor/server/premium/GrantService.java`, `AdminPremiumController.java`
- Modify: `PremiumDtos.java`, `PremiumOpenApi.java`
- Test: `server/src/test/java/za/kaapspoor/server/premium/AdminPremiumApiTest.java`

**Interfaces:**
- All under `/api/v1/admin/premium/**`, which `SecurityConfig` already keeps for `ADMIN` (`/api/v1/admin/**`); anyone else gets 403.
  - `GET /api/v1/admin/premium/accounts?email=` → `AdminAccount`: `id`, `displayName`, `email`, `foundingTester`, `trialUsedAt`, the `Entitlement`, its `subscriptions` (source, plan, state, periodEnd, willRenew, sandbox, duplicate; never the reference in full, only its last 6 characters) and its `grants`. Exact, normalised email; 404 when there is none or the account is deleted.
  - `POST /api/v1/admin/premium/grants` `{ userId, reason, endsAt?, note? }` → 201 with the grant. `reason` is `SUPPORT` or `OWNER` here; `TESTER` comes only from a code. `endsAt` in the past is 400. `note` up to 200 characters.
  - `DELETE /api/v1/admin/premium/grants/{id}` → 204; sets `revoked_at`. A second call is 204 and changes nothing.
- `GrantService.grant(UUID userId, String reason, Instant endsAt, String note, UUID by)` and `revoke(UUID id)`, for Task 6 to reuse.
- Grants work in every mode (they can be prepared while `OFF`); `OFF` simply ignores them.

- [ ] **Step 1: Write failing tests** (admin made by `update app_user set role = 'ADMIN'`, as `ContentReportApiTest` does):
  - `aNonAdminIs403OnEveryPath`, `signedOutIs401`.
  - `findByEmailIgnoresCaseAndSpaces`, `anUnknownOrDeletedEmailIs404`.
  - `aGrantMakesTheAccountPremiumUntilItsDate`, read back through `GET /me/premium` as that account.
  - `anOpenGrantHasNoUntil`.
  - `revokingEndsItAtOnce`, `revokingTwiceIs204`.
  - `aPastEndDateIs400`, `aTesterReasonIs400`, `aLongNoteIs400`.
  - `theReferenceIsNeverShownWhole`.
- [ ] **Step 2:** Run `./mvnw test -Dtest=AdminPremiumApiTest` and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the test and expect PASS.
- [ ] **Step 5:** Commit: `An admin can look up an account's Premium and give or take it by hand`.

### Task 6: Tester codes

**Files:**
- Create: `server/src/main/java/za/kaapspoor/server/premium/TesterCodeService.java`, `TesterCodeController.java`
- Modify: `AdminPremiumController.java`, `PremiumDtos.java`, `PremiumOpenApi.java`
- Test: `server/src/test/java/za/kaapspoor/server/premium/TesterCodeApiTest.java`

**Interfaces:**
- Admin:
  - `POST /api/v1/admin/premium/tester-codes` `{ label, maxUses, expiresAt, grantEndsAt }` → 201 `TesterCode` (`code`, `label`, `maxUses`, `used`, `expiresAt`, `grantEndsAt`). The server makes the code: 10 characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (no 0, O, 1, I, L), from `SecureRandom`. `maxUses` 1 to 500; `label` 1 to 60 characters; both dates in the future, else 400.
  - `GET /api/v1/admin/premium/tester-codes` → every code, newest first, with `used`.
  - `DELETE /api/v1/admin/premium/tester-codes/{code}` → 204; sets `expires_at` to now. People who already used it keep what they have.
- Anyone signed in: `POST /api/v1/me/premium/tester-code` `{ code }` → 200 with the `PremiumResponse`.
  - The code is read case-insensitively with spaces and hyphens removed.
  - It sets `founding_tester` and adds a `TESTER` grant ending at the code's `grantEndsAt`.
  - Used again by the same account: 200, nothing new.
  - Unknown, expired or full: 404, detail `"That code isn't valid any more."` One answer for all three, so codes cannot be probed.
  - Mode `OFF`: 404, the same detail.
  - At most 10 tries an hour per account, kept in memory as `SearchLimiter` is; over that 429, `"Too many tries. Try again in an hour."`
  - The cap is held in SQL: lock the `tester_code` row `for update`, count its uses, then insert.

- [ ] **Step 1: Write failing tests** (mode `TESTERS`):
  - `anAdminMakesACodeAndSeesItListed`; `aNonAdminIs403`.
  - `aCodeHasNoLookalikeCharacters` (a hundred made, none contains `0 O 1 I L`).
  - `usingACodeMakesATesterWithPremiumUntilTheGrantEnds`.
  - `theSameAccountTwiceIsOneUseAndOneGrant`.
  - `lowerCaseSpacesAndHyphensAreAccepted`.
  - `aFullCodeIs404`; `twoPeopleAtOnceOnTheLastPlace`: two threads, exactly one 200 and one 404, `used` equals `maxUses`.
  - `anExpiredCodeIs404`, `anUnknownCodeIs404`, and all three 404 bodies are identical.
  - `closingACodeStopsNewUsesAndKeepsOldOnes`.
  - `elevenTriesInAnHourIs429`.
  - `modeOffIs404` (nested class).
  - `afterTheGrantEndsTheyAreFreeButStillATester`: clock past `grantEndsAt`; `premium` false, `foundingTester` true.
- [ ] **Step 2:** Run `./mvnw test -Dtest=TesterCodeApiTest` and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the test and expect PASS.
- [ ] **Step 5:** Commit: `Tester codes: the owner makes one, and using it gives a closed tester Premium for the test`.

### Task 7: Account deletion, and the published API

**Files:**
- Modify: `server/src/main/java/za/kaapspoor/server/account/AccountDeletionService.java`
- Modify: `server/openapi.json` (snapshot), `app/src/lib/api/schema.d.ts` (generated by `npm run gen:api`)
- Test: `server/src/test/java/za/kaapspoor/server/account/AccountDeletionApiTest.java`

**Interfaces:**
- Deleting an account: its grants are revoked (`revoked_at` set; rows kept, they hold no name); its `tester_code_use` rows are deleted; `founding_tester` goes false and `free_region_group`, `free_region_chosen_at` go null; `trial_used_at` is kept. Its `subscription` and `billing_event` rows are **kept**, tied to the marker row, as the design's "Deleting an account that has a subscription" says. Telling the hiker about a live subscription, and stopping a web one's renewal, are plans 2 and 3.
- A deleted account's `GET /me/premium` is 401, as every endpoint is.

- [ ] **Step 1: Write failing tests:** `deletionRevokesGrantsAndForgetsTheTesterMark`; `deletionKeepsSubscriptionAndEventRows`; `aCodeUsedByADeletedAccountHasItsPlaceBack` (`used` goes down by one).
- [ ] **Step 2:** Run `./mvnw test -Dtest=AccountDeletionApiTest` and expect FAIL.
- [ ] **Step 3:** Implement, then refresh the snapshot with `./mvnw test -Dtest=OpenApiSnapshotTest -Dopenapi.update=true`, and run `npm run gen:api` in `app/`.
- [ ] **Step 4:** Run `./mvnw verify` and expect every test to PASS. Run `npm run check` in `app/` and expect no errors. Check the diff of `server/openapi.json` holds only: `/api/v1/me/premium`, `/api/v1/me/premium/tester-code`, the three `/api/v1/admin/premium/...` groups, and their schemas.
- [ ] **Step 5:** Commit: `Deleting an account ends its grants and tester mark; the API description has the Premium endpoints`.

### Task 8: The app asks, and remembers the answer

**Files:**
- Create: `app/src/lib/premium/entitlement.ts`, `app/src/lib/premium/entitlement.test.ts`
- Modify: `app/src/routes/+layout.svelte` (start it once, beside the session)

**Interfaces:**
- Produces:
  ```ts
  export type PremiumAnswer = components['schemas']['PremiumResponse'];
  export interface Kept { answer: PremiumAnswer; heardAt: number }   // heardAt: this device's clock, ms
  /** The design's offline rules 1 and 2, as one pure function. `kept` null means never heard. */
  export function premiumNow(kept: Kept | null, now: number): boolean;
  export const RENEWING_ALLOWANCE_MS = 30 * 24 * 60 * 60 * 1000;
  /** The last answer for the signed-in account, or null signed out or before the first one. */
  export const premiumAnswer: Readable<PremiumAnswer | null>;
  /** True when the signed-in account counts as premium right now, by premiumNow. */
  export const isPremium: Readable<boolean>;
  /** Asks the server. Keeps the old answer on any failure. Never throws. Resolves true when a fresh answer arrived. */
  export function refreshPremium(): Promise<boolean>;
  /** Wires it to the session: asks on sign-in and when the page comes back to the front; forgets on sign-out. */
  export function startPremium(opts?: { storage?: Storage; now?: () => number }): () => void;
  ```
- `premiumNow`: null → false. `answer.premium` false → false. `until` absent (an open grant) → true. `willRenew` true → true while `now <= until + RENEWING_ALLOWANCE_MS`. Otherwise true while `now <= until`.
- The answer is kept in `localStorage` under `spoorsny.premium:<userId>`, so two accounts on one phone never read each other's, and a restart with no signal still has it. Signing out removes that account's key from memory but leaves it stored; signing in as someone else reads theirs or nothing.
- A 401 (the session has ended by itself) keeps the stored answer, as the design's rule 2 says. Only an answer from the server replaces it.
- Nothing on screen changes in this plan. No component reads `isPremium` yet.

- [ ] **Step 1: Write failing tests:**
  - `premiumNow`: never heard is false; a free answer is false; an open grant is true; renewing is true 29 days past `until` and false 31 days past; not renewing is true at `until` and false a minute after; a trial that will renew follows the renewing rule.
  - `aFreshAnswerReplacesTheKeptOne`, in both directions (premium to free at once: rule 1).
  - `aFailedAskKeepsTheOldAnswer`: fetch rejects, then a 500, then a 401; `premiumAnswer` unchanged each time and `refreshPremium` resolves false.
  - `theAnswerSurvivesARestart`: start, answer, stop; start again with fetch failing; `isPremium` is true.
  - `twoAccountsNeverShareAnAnswer`: A premium, sign out, B signs in with fetch failing; `isPremium` false.
  - `signedOutIsAlwaysFree`.
  - `itAsksOnSignInAndWhenThePageComesBack` (a `visibilitychange` to visible), and not more than once a minute for the latter.
- [ ] **Step 2:** Run `npm test -- src/lib/premium/entitlement.test.ts` and expect FAIL.
- [ ] **Step 3:** Implement, using `api()` from `$lib/account/session` as the friends code does.
- [ ] **Step 4:** Run the test and `npm run check`; expect PASS.
- [ ] **Step 5:** Commit: `The app asks whether the account has Premium and remembers the answer with no signal`.

### Task 9: The tester-code page

**Files:**
- Create: `app/src/lib/premium/tester-code.ts`, `app/src/lib/premium/tester-code.test.ts`
- Create: `app/src/routes/t/+page.svelte`, `app/src/routes/t/page.test.ts`
- Modify: `app/src/routes/+layout.svelte` (use a held code after sign-in, as it does a held invite)

**Interfaces:**
- Produces in `tester-code.ts`:
  ```ts
  export function testerUrl(code: string): string;                 // https://spoorsny.app/t#c=<code>
  export function readTesterCode(hash: string): string | null;     // from location.hash; null unless 6 to 20 letters, digits, spaces or hyphens
  export function useTesterCode(code: string): Promise<PremiumAnswer>;   // POST /api/v1/me/premium/tester-code; then refreshPremium()
  export function holdTesterCode(code: string): void;              // localStorage 'spoorsny.testerCode', with the time
  export function useHeldTesterCode(): Promise<PremiumAnswer | null>;    // null when none, older than 1 hour, or it failed; always clears it
  ```
- `/t` page states, each one sentence and at most one button:
  - no code in the address → "This tester link isn't complete. Ask for it to be sent again."
  - signed out → "Sign in or create an account to use this tester code." with a button to `/account` that first calls `holdTesterCode(code)`.
  - signed in, working → "Checking the code…"
  - success → "Thank you for testing Spoorsny. You have Premium until 28 February." (the grant's date, from `until`), with a button "Open the map".
  - 404 → "That code isn't valid any more."; 429 → the server's sentence; anything else → "Something went wrong. Try again." with "Try again".
- The code is removed from the address once read (`history.replaceState`), as the invite page does.
- The page is not linked from anywhere and is left out of the sitemap.

- [ ] **Step 1: Write failing tests:**
  - `tester-code.test.ts`: `testerUrl` and `readTesterCode` round-trip; null for `''`, `#c=`, `#c=<script>`, a 3-character and a 60-character code; `aHeldCodeOlderThanAnHourIsDropped`; `aHeldCodeIsClearedWhetherOrNotItWorked`.
  - `page.test.ts`: each of the six states; the code is gone from the address after reading; the signed-out button holds the code and links to `/account`; success refreshes the kept answer.
- [ ] **Step 2:** Run `npm test -- src/lib/premium/tester-code.test.ts src/routes/t` and expect FAIL.
- [ ] **Step 3:** Implement, following `app/src/routes/f/+page.svelte` and `$lib/friends/invite.ts` for shape.
- [ ] **Step 4:** Run the tests, `npm run check` and `npm run build`; expect PASS and the `/t` page in `app/build`.
- [ ] **Step 5:** Commit: `A closed tester opens their link and has Premium for the test`.

### Task 10: The admin page gains Premium

**Files:**
- Create: `app/src/lib/premium/admin.ts`, `app/src/lib/premium/admin.test.ts`
- Create: `app/src/lib/components/AdminPremium.svelte`, `AdminPremium.test.ts`
- Modify: `app/src/routes/admin/+page.svelte`, `app/src/routes/admin/page.test.ts`

**Interfaces:**
- `admin.ts`: `findAccount(email)`, `grantPremium(userId, reason, endsAt, note)`, `revokeGrant(id)`, `testerCodes()`, `makeTesterCode(label, maxUses, expiresAt, grantEndsAt)`, `closeTesterCode(code)`, each a thin call through `ask` as `$lib/friends/admin.ts` is.
- `AdminPremium`, shown under the reports list on `/admin` to an admin only, in two parts:
  - **"Premium for an account"**: an email box and "Find". The result shows the name, whether premium and until when, each subscription (where paid, plan, state, date, "test purchase" when sandbox, "duplicate" when marked) and each grant with "End it". Below, "Give Premium": a reason (Support, Owner), an optional end date, a note, and "Give". Ending or giving asks first.
  - **"Tester codes"**: the list (label, code, used of max, expires, Premium until) with "Copy link" (`testerUrl`) and "Close", and "New code": label, how many people, expires on, Premium until.
- A 403 shows the page's existing "This page is for Spoorsny's admins."

- [ ] **Step 1: Write failing tests:** `admin.test.ts` for each call's path and body; `AdminPremium.test.ts`: a found account's rows; "no account with that address"; giving asks first then shows the new grant; ending a grant; a new code appears at the top; "Copy link" writes the `/t#c=` address to the clipboard; a 403 shows the admins-only sentence; `page.test.ts`: the section is absent for a non-admin.
- [ ] **Step 2:** Run `npm test -- src/lib/premium/admin.test.ts src/lib/components/AdminPremium.test.ts src/routes/admin` and expect FAIL.
- [ ] **Step 3:** Implement, with the page's own classes (`ks-btn`, the list styles already there). No new colours.
- [ ] **Step 4:** Run the tests and `npm run check`; expect PASS.
- [ ] **Step 5:** Commit: `The admin page looks up an account's Premium, gives it by hand, and makes tester codes`.

### Task 11: The `@core` browser test, and a check against a local stack

**Files:**
- Create: `app/e2e/premium.spec.ts`

**Interfaces:**
- Two Playwright tests tagged `@core`, needing no server (the site's own pages, with the API answered by `page.route`):
  1. `a tester link asks a signed-out visitor to sign in, and keeps the code`: open `/t#c=ABCDEFGHJK`; the sign-in sentence shows; the address no longer holds the code; the button goes to `/account`; `localStorage['spoorsny.testerCode']` holds the code.
  2. `a tester link with no code says so`: open `/t`; the "isn't complete" sentence shows, with no button.
- One more, not tagged (it runs nightly): signed in through a routed `/auth/login` and `/me`, a routed 200 from the tester-code endpoint shows the thank-you sentence with the date.

- [ ] **Step 1:** Write the three tests. Run `npx playwright test e2e/premium.spec.ts` and expect PASS (Tasks 8 and 9 are in). If one fails, the page is wrong, not the test: fix the page.
- [ ] **Step 2:** Run `npm run test:core` and expect PASS.
- [ ] **Step 3: A live check against a local stack**, with Playwright and not the Chrome extension (see the memory note "Live browser checks"). Start the server locally with `KAAPSPOOR_PREMIUM_MODE=TESTERS` and the site with `npm run dev`. Then:
  - register an account, make it `ADMIN` in the local database, open `/admin`, make a tester code for 2 people;
  - in a second browser context register another account, open the copied link, see the thank-you sentence, and see `premium: true` from `GET /api/v1/me/premium`;
  - on `/admin`, find that account by email, see the `TESTER` grant, end it, and see `premium: false` on the next ask;
  - restart the server with the mode unset: the same account's answer is free, and the link says the code isn't valid.
  Write what was seen, with the date, at the end of this file under "Live check".
- [ ] **Step 4:** Run `./mvnw verify` in `server/`, and `npm test`, `npm run check` and `npm run test:core` in `app/`. Expect all PASS.
- [ ] **Step 5:** Commit: `Browser tests for the tester link`.

---

## When this plan is done

- `origin/main` behaves exactly as before for everyone: the mode is `OFF` unless `KAAPSPOOR_PREMIUM_MODE` is set, and nothing on screen reads the entitlement.
- **Before merging:** fix the migration's number against `origin/main` again (Global Constraints). Ask the owner before pushing `main`.
- **The owner may then** set `KAAPSPOOR_PREMIUM_MODE=TESTERS` on Fly whenever tester codes are wanted. It is safe before anything is sold: `canBuy` has nothing to act on yet.
- **Plan 2 (buying in the app)** writes a `Cashier` for `PLAY`, its webhook (which calls `BillingEvents.firstSight` then `SubscriptionSync.refresh`), `POST /me/premium/refresh`, and the app's Premium page reading `premiumAnswer`.
- **Plan 3 (buying on the website)** writes a `Cashier` for `WEB`, its own migration for `payment` and `trial_card`, and acts on the `duplicate` mark.
- **Plan 4 (the offline-region limit)** writes the free-map columns and reads `isPremium`.
- **Plan 5 (photos by plan, and the badge)** reads `PremiumService` where uploads are signed, and `Entitlement.paid` for the badge. It needs `photos` on `main`.

## As built (2026-12-24)

All eleven tasks are done, on branch `premium-entitlement`. Where the build differs from the text above:

- **The migration is `V28__premium.sql`** (see Global Constraints; it was V27 until 2026-12-25). **Recheck it against `origin/main` when
  merging.** Two things can go wrong: `origin/main` may by then hold a V28 or higher, and then this file takes
  the next number; and this must not reach the live database **before** the migrations numbered below it,
  because Flyway refuses a lower number once a higher one has run, and out-of-order is not
  to be switched on.
- **Queries use `JdbcTemplate` with `?` parameters**, as the rest of the server does, not named parameters.
- **No `PremiumOpenApi.java`.** Every nullable field is a string, an enum or a time, which the annotations
  can spell (`types = {"string", "null"}`), as `ModerationDtos` does. Nothing needed the `oneOf` customizer.
- **`Limits` is named `PremiumLimits`**, since schema names are shared by the whole API description.
- **A grant's reason is the enum `GrantReason`**, not a string. `GrantService.give` is the admin's checked
  entry; `GrantService.grant` is the unchecked one that the tester codes reuse.
- **The mode-`OFF` tests are in one class, `PremiumModeOffTest`,** not in nested classes of four others:
  one Spring context and one database for all of them.
- **`AdminAccount` also carries `mode`,** so the admin page can say "Premium is switched off on the server,
  so nothing here counts yet" beside a grant made ahead of time.
- **`entitlement` also reports a live subscription that gives no premium** (`ON_HOLD`, or `ACTIVE` a day
  past its date and not yet re-asked), with `premium` false, so the later Premium page can say where to fix
  the payment. A deleted account is never premium.
- **The daily check leaves out a source with no configured cashier in its query,** so 500 unaskable rows
  cannot crowd out the ones that can be asked about.
- **An extra file, `TesterCodeLimiter.java`,** as `SearchLimiter` is its own file. (Gone since 2026-12-25: see
  "Brought up to date".)
- **`premiumNow` counts time from the server's `asOf`,** using the phone's clock only for how long ago the
  answer was heard: a phone set to the wrong day neither loses premium early nor keeps it late.
- **A code held through sign-in:** on success the layout goes to `/t`, which shows the thank-you (a small
  `testerWelcome` store carries the answer there). A held code that fails says nothing, as a held invite does.
- **No signal on `/t`** shows the app's own "Can't reach Spoorsny right now…" sentence with "Try again",
  not the general "Something went wrong".
- **Closing a tester code asks first,** as ending a grant does.
- **Step order.** The server tests were written before the code but first run with it (a red run there is
  only a compile error); the app's tests were run red first. `./mvnw verify` was run after Task 7 and at
  the end, not after Task 1.

For the owner to look at:

- **A session that ends by itself signs the app out, and signed out is free** (this plan's rule). The
  design's offline rule 2 lists "a session that has ended by itself" among the cases that keep the last
  answer. The answer is still stored and returns on signing in, even with no signal, and plan 4 never
  touches downloaded maps without a fresh answer, so nothing is lost; but plan 4 should decide whether a
  signed-out phone keeps its maps' premium until someone signs in.
- The two other points once listed here (whole references in the "two subscriptions" email, and the email in the
  address of the admin's look-up) were settled on 2026-12-25, below.

## Brought up to date (2026-12-25)

Rebased onto an `origin/main` with email verification, photos, hidden zones, places visited, comments, profiles,
pictures and error reports. What changed in this plan's own work:

- **`V28__premium.sql`**, word for word the old V27. `PremiumMigrationTest` runs it over a database stopped at V27
  with rows in it, in order.
- **The admin's look-up is `POST /api/v1/admin/premium/accounts/look-up` with `{ email }`.** The old
  `GET …/accounts?email=` is gone.
- **`GET /api/v1/me/premium/record`** gives a person everything kept about their premium, and "Export my data" puts
  it in the file. An account with nothing in it gets a file that does not mention Premium. A reference is cut to its
  last six characters, and who gave a grant is left out. A grant's note is included, and the admin page says so
  beside the box. A test names every premium column, so that a new one must be exported or left out on purpose.
- **Limits** are in `RateLimits` with the rest: asking (120 in 10 minutes), the record (20 an hour), tester codes
  (10 an hour) and everything an admin does here (120 an hour), each per account.
- **Deleting an account** also blanks the notes on its grants and puts the badge switch back to its default. The app
  forgets the answer it kept.
- **Claiming a never-verified account** (`ClaimedAccount`) ends the Premium a tester code gave whoever registered it,
  forgets the code and their free map, and gives the code its place back, so the owner may use it. Premium given by
  hand stays. Plans 2 and 3 let only a verified address buy, so a claimed account never has a subscription.
- **Error reports**, the server's and the app's, take out purchase tokens, Google order numbers, Paystack codes, both
  sides' keys and tester codes.
- **The "two subscriptions" email** carries the account id and the last six characters of each reference.
- **No other member is told who has premium,** and a test holds the profile, the friends list and the search to it.

**Before `KAAPSPOOR_PREMIUM_MODE` is set to `TESTERS`,** the privacy page needs a line on what is then kept: the
tester mark, the code used, and Premium given by hand. The design has the policy's changes in plan 6, before anything
is sold; tester codes store something sooner than that.

## Live check

Run on 2026-12-24 with Playwright (Chromium) against a local stack: a throwaway `postgis/postgis:16-3.4`
container, the packaged server with `KAAPSPOOR_PREMIUM_MODE=TESTERS`, and the built site served by
`vite preview` (`npm run dev` answered 403 for its own modules from inside this worktree's `.claude`
folder, so the built site stood in for it).

- **Admin.** An account registered, made `ADMIN` in the database, signed in on `/account`, opened `/admin`:
  "No tester codes yet." Made a code for 2 people, expiring 31 January 2027, Premium until 28 February 2027.
  Its row read "Live check club | (the code) | 0 of 2 used · Expires 31 Jan 2027 · Premium until 28 Feb
  2027". "Copy link" put `https://spoorsny.app/t#c=<code>` on the clipboard and showed "Link copied."
- **Tester, in a second browser context.** Opened the copied link (on the local site): "Sign in or create
  an account to use this tester code.", and the address was `/t` with no code in it. Created an account
  from there and was returned to `/t`: "Thank you for testing Spoorsny. You have Premium until 28 February."
  `GET /api/v1/me/premium` as that account: `premium: true`, `until: 2027-02-28T21:59:59Z`,
  `foundingTester: true`, `canBuy: true`, limits 100 and 5000000000.
- **Admin again.** Found the tester by email: "Premium until 28 Feb 2027", and under it "Tester · until
  28 Feb 2027 | Tester code (the code) (Live check club)" with "End it". "End it" asked "End this Premium
  for Live Tester now?"; after "End Premium" the account read "Not Premium" and the grant "Tester · ended
  24 Dec 2026". The tester's next `GET /api/v1/me/premium`: `premium: false`, `foundingTester: true`,
  limits 20 and 500000000; the answer kept on the tester's device changed to free when their page was
  next opened.
- **The mode unset.** The server restarted with no `KAAPSPOOR_PREMIUM_MODE`, and the tester's grant put
  back by hand in the database so that only the mode stood in the way: `premium: false`, `canBuy: false`.
  A new signed-in account opening the same link: "That code isn't valid any more."
