package za.kaapspoor.server.premium;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static za.kaapspoor.server.premium.PremiumFixtures.sub;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.mail.RecordingMailerConfig;
import za.kaapspoor.server.mail.RecordingMailerConfig.RecordingMailer;
import za.kaapspoor.server.media.InMemoryMediaStoreConfig;
import za.kaapspoor.server.premium.PremiumApi.User;
import za.kaapspoor.server.premium.revenuecat.FakeRevenueCat;

/** Buying in the app, with RevenueCat's keys set and RevenueCat itself faked: asking, the webhook, the reminder, leaving. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, RecordingMailerConfig.class, FakeRevenueCat.Config.class,
    InMemoryMediaStoreConfig.class})
@ActiveProfiles("test")
@TestPropertySource(properties = {"kaapspoor.premium.mode=ON", "kaapspoor.premium.revenuecat.api-key=test-key",
    "kaapspoor.premium.revenuecat.webhook-secret=" + PremiumRefreshApiTest.SECRET})
class PremiumRefreshApiTest {

    static final String SECRET = "Bearer what-the-owner-chose";
    private static final String HOOK = "/api/v1/billing/revenuecat";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired FakeRevenueCat revenueCat;
    @Autowired RecordingMailer mailer;
    @Autowired TrialReminder reminder;
    @Autowired SubscriptionCheck check;
    @Autowired SubscriptionSync sync;
    @Autowired PlayFarewell farewell;
    @Autowired PremiumRounds rounds;

    private PremiumApi api;
    private Instant now;

    @BeforeEach
    void clean() {
        clock.reset();
        revenueCat.reset();
        mailer.failing = false;
        TestData.wipe(jdbc);
        api = new PremiumApi(mvc, json, jdbc);
        now = clock.instant();
        rounds.startAfresh();
    }

    /** An account whose address is confirmed. The emails sent while making it are not the test's. */
    private User hiker(String name) throws Exception {
        User u = api.user(name);
        jdbc.update("update app_user set email_verified = true where id = ?", u.id());
        mailer.sent.clear();
        return u;
    }

    private ResultActions refresh(User u) throws Exception {
        return mvc.perform(post("/api/v1/me/premium/refresh").header("Authorization", u.auth()));
    }

    private ResultActions hook(String secret, String body) throws Exception {
        var request = post(HOOK).contentType(MediaType.APPLICATION_JSON).content(body);
        return mvc.perform(secret == null ? request : request.header("Authorization", secret));
    }

    private static String event(String id, String type, String more) {
        return "{\"api_version\": \"1.0\", \"event\": {\"id\": \"" + id + "\", \"type\": \"" + type + "\"" + more + "}}";
    }

    private static String event(String id, UUID user) {
        return event(id, "RENEWAL", ", \"app_user_id\": \"" + user + "\", \"original_app_user_id\": \"" + user
                + "\", \"aliases\": [\"" + user + "\", \"$RCAnonymousID:8069238d6049ce87cc529853916d624c\"],"
                + " \"product_id\": \"premium:yearly\", \"store\": \"PLAY_STORE\", \"something_new\": {\"a\": 1}");
    }

    private int events() {
        return jdbc.queryForObject("select count(*) from billing_event where type <> 'TRIAL_REMINDER'", Integer.class);
    }

    // ---- refresh

    @Test
    void afterAPurchaseTheServerAsksAndTheAccountHasPremium() throws Exception {
        User u = hiker("Buyer");
        JsonNode before = api.premiumOf(u);
        assertThat(before.get("playAvailable").asBoolean()).isTrue();
        assertThat(before.get("canBuy").asBoolean()).isTrue();
        revenueCat.trial(u.id(), "GPA.1-2-3-4", now.plus(Duration.ofDays(7)), false);

        refresh(u).andExpect(status().isOk())
                .andExpect(jsonPath("$.premium").value(true))
                .andExpect(jsonPath("$.state").value("TRIAL"))
                .andExpect(jsonPath("$.plan").value("YEARLY"))
                .andExpect(jsonPath("$.source").value("PLAY"))
                .andExpect(jsonPath("$.trialAvailable").value(false))
                .andExpect(jsonPath("$.canBuy").value(false));
        assertThat(revenueCat.asked).containsExactly("read " + u.id());
        assertThat(mailer.sent).isEmpty(); // a week ahead is no time for the reminder
    }

    @Test
    void aTesterWhoSubscribesIsToldWhenTheyWillBeCharged() throws Exception {
        User u = hiker("Tester");
        Instant grantEnd = now.plus(Duration.ofDays(60));
        PremiumFixtures.grant(jdbc, u.id(), "TESTER", grantEnd);
        assertThat(api.premiumOf(u).hasNonNull("periodEnd")).isFalse();
        Instant charged = now.plus(Duration.ofDays(7));
        revenueCat.trial(u.id(), "GPA.1", charged, false);
        refresh(u).andExpect(status().isOk());
        JsonNode n = api.premiumOf(u);
        assertThat(Instant.parse(n.get("until").asText())).isEqualTo(grantEnd);
        assertThat(Instant.parse(n.get("periodEnd").asText())).isEqualTo(charged);
    }

    @Test
    void nothingBoughtChangesNothing() throws Exception {
        User u = hiker("Looking");
        refresh(u).andExpect(status().isOk()).andExpect(jsonPath("$.premium").value(false))
                .andExpect(jsonPath("$.canBuy").value(true));
    }

    @Test
    void refreshNeedsSigningInAndALivingAccount() throws Exception {
        mvc.perform(post("/api/v1/me/premium/refresh")).andExpect(status().isUnauthorized());
        User u = hiker("Gone");
        jdbc.update("update app_user set deleted_at = now() where id = ?", u.id());
        refresh(u).andExpect(status().isUnauthorized());
        assertThat(revenueCat.asked).isEmpty();
    }

    @Test
    void whenRevenueCatDoesNotAnswerPremiumStaysAsItWas() throws Exception {
        User u = hiker("Patient");
        sub(jdbc, u.id(), Source.PLAY, SubState.ACTIVE, now.plus(Duration.ofDays(5)));
        revenueCat.failing = true;
        refresh(u).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.detail").value(PremiumController.NO_ANSWER));
        assertThat(api.premiumOf(u).get("premium").asBoolean()).isTrue();
    }

    @Test
    void aSubscriptionOfAnotherAccountIsRefusedWithTheReason() throws Exception {
        User first = hiker("First");
        User second = hiker("Second");
        revenueCat.holds(first.id(), "GPA.1", now.plus(Duration.ofDays(100)));
        revenueCat.holds(second.id(), "GPA.1", now.plus(Duration.ofDays(100)));
        refresh(first).andExpect(status().isOk());

        refresh(second).andExpect(status().isConflict()).andExpect(jsonPath("$.detail").value(
                "This Google account's subscription belongs to another Spoorsny account. Sign in to that one, or write to us."));
        assertThat(api.premiumOf(second).get("premium").asBoolean()).isFalse();
        assertThat(api.premiumOf(first).get("premium").asBoolean()).isTrue();
    }

    @Test
    void aDeletedAccountsSubscriptionFollowsItsBuyer() throws Exception {
        User first = hiker("Old account");
        User second = hiker("New account");
        revenueCat.holds(first.id(), "GPA.1", now.plus(Duration.ofDays(100)));
        refresh(first).andExpect(status().isOk());
        jdbc.update("update app_user set deleted_at = now(), email = null where id = ?", first.id());
        revenueCat.holds(second.id(), "GPA.1..3", now.plus(Duration.ofDays(465)));

        refresh(second).andExpect(status().isOk()).andExpect(jsonPath("$.premium").value(true));
        assertThat(jdbc.queryForObject("select count(*) from subscription", Integer.class)).isEqualTo(1);
    }

    @Test
    void aTestPurchaseGivesAnOrdinaryAccountNothing() throws Exception {
        User u = hiker("Test card");
        revenueCat.trial(u.id(), "GPA.1", now.plus(Duration.ofMinutes(3)), true);
        refresh(u).andExpect(status().isOk()).andExpect(jsonPath("$.premium").value(false));
        assertThat(mailer.sent).isEmpty();
    }

    @Test
    void theDailyCheckLeavesDeletedAccountsAlone() throws Exception {
        User u = hiker("Left long ago");
        sub(jdbc, u.id(), Source.PLAY, SubState.ACTIVE, now.minus(Duration.ofDays(3)));
        jdbc.update("update app_user set deleted_at = now() where id = ?", u.id());
        assertThat(check.runOnce()).isZero();
        assertThat(revenueCat.asked).isEmpty(); // asking would make them a customer there again
    }

    // ---- who is offered the tester price

    @Test
    void theTesterPriceIsForTestersAndForSixtyDaysAfterItEnds() throws Exception {
        User u = hiker("Ordinary");
        assertThat(api.premiumOf(u).get("testerPrice").asBoolean()).isFalse();
        jdbc.update("update app_user set founding_tester = true where id = ?", u.id());
        assertThat(api.premiumOf(u).get("testerPrice").asBoolean()).isTrue();

        String reference = sub(jdbc, u.id(), Source.PLAY, Plan.YEARLY_TESTER, SubState.ACTIVE,
                now.minus(Duration.ofDays(61)), null, false, false);
        assertThat(api.premiumOf(u).get("testerPrice").asBoolean()).isTrue(); // still theirs, whatever its date
        jdbc.update("update subscription set state = 'EXPIRED' where reference = ?", reference);
        assertThat(api.premiumOf(u).get("testerPrice").asBoolean()).isFalse();
        jdbc.update("update subscription set period_end = ? where reference = ?",
                PremiumFixtures.at(now.minus(Duration.ofDays(59))), reference);
        assertThat(api.premiumOf(u).get("testerPrice").asBoolean()).isTrue();
    }

    // ---- the webhook

    @Test
    void theWebhookNeedsTheSecret() throws Exception {
        User u = hiker("Target");
        revenueCat.holds(u.id(), "GPA.1", now.plus(Duration.ofDays(100)));
        hook(null, event("e1", u.id())).andExpect(status().isUnauthorized());
        hook("Bearer something-else", event("e1", u.id())).andExpect(status().isUnauthorized());
        hook(u.auth(), event("e1", u.id())).andExpect(status().isUnauthorized());
        assertThat(events()).isZero();
        assertThat(revenueCat.asked).isEmpty();
    }

    @Test
    void anEventIsANudgeToAsk() throws Exception {
        User u = hiker("Renewed");
        revenueCat.holds(u.id(), "GPA.1", now.plus(Duration.ofDays(365)));
        hook(SECRET, event("e1", u.id())).andExpect(status().isOk());
        assertThat(api.premiumOf(u).get("state").asText()).isEqualTo("ACTIVE");
        assertThat(jdbc.queryForObject("select user_id from billing_event where event_id = 'e1'", UUID.class))
                .isEqualTo(u.id());

        // Sent again: seen, and not acted on.
        hook(SECRET, event("e1", u.id())).andExpect(status().isOk());
        assertThat(revenueCat.asked).containsExactly("read " + u.id());
    }

    @Test
    void anEventWeCouldNotActOnCountsWhenItIsSentAgain() throws Exception {
        User u = hiker("Unlucky");
        revenueCat.holds(u.id(), "GPA.1", now.plus(Duration.ofDays(365)));
        revenueCat.failing = true;
        hook(SECRET, event("e1", u.id())).andExpect(status().isServiceUnavailable());
        assertThat(events()).isZero();
        revenueCat.failing = false;
        hook(SECRET, event("e1", u.id())).andExpect(status().isOk());
        assertThat(api.premiumOf(u).get("premium").asBoolean()).isTrue();
    }

    @Test
    void anEventCutShortByTheServerStoppingCountsWhenItIsSentAgain() throws Exception {
        User u = hiker("Mid-deploy");
        revenueCat.holds(u.id(), "GPA.1", now.plus(Duration.ofDays(365)));
        revenueCat.stopped = true;
        hook(SECRET, event("e1", u.id())).andExpect(status().isInternalServerError());
        revenueCat.stopped = false;
        hook(SECRET, event("e1", u.id())).andExpect(status().isOk());
        assertThat(api.premiumOf(u).get("premium").asBoolean()).isTrue();
    }

    @Test
    void nobodyWeKnowIsNotAskedAbout() throws Exception {
        User gone = hiker("Deleted");
        jdbc.update("update app_user set deleted_at = now() where id = ?", gone.id());
        hook(SECRET, event("e1", UUID.randomUUID())).andExpect(status().isOk());
        hook(SECRET, event("e2", gone.id())).andExpect(status().isOk());
        hook(SECRET, event("e3", "INITIAL_PURCHASE", ", \"app_user_id\": \"$RCAnonymousID:80\"")).andExpect(status().isOk());
        hook(SECRET, event("e4", "TEST", "")).andExpect(status().isOk());
        hook(SECRET, event("e5", "SOMETHING_NEW", ", \"aliases\": null")).andExpect(status().isOk());
        assertThat(revenueCat.asked).isEmpty();
        assertThat(events()).isEqualTo(5);
    }

    @Test
    void aTransferIsReadOnBothSides() throws Exception {
        User from = hiker("From");
        User to = hiker("To");
        hook(SECRET, event("e1", "TRANSFER", ", \"transferred_from\": [\"" + from.id() + "\"], \"transferred_to\": [\""
                + to.id() + "\"]")).andExpect(status().isOk());
        assertThat(revenueCat.asked).containsExactly("read " + from.id(), "read " + to.id());
    }

    @Test
    void whatIsNotAnEventIsRefused() throws Exception {
        for (String body : new String[] {"nonsense", "[]", "{}", "{\"event\": 3}", "{\"event\": {\"type\": \"TEST\"}}"}) {
            hook(SECRET, body).andExpect(status().isBadRequest());
        }
        mvc.perform(post(HOOK).header("Authorization", SECRET)).andExpect(status().isBadRequest());
    }

    // ---- the reminder

    @Test
    void aFreeWeekIsRemindedOnceTwoDaysBefore() throws Exception {
        User u = hiker("On trial");
        clock.set(Instant.parse("2027-03-07T21:30:00Z"));
        // Half past ten at night on the 14th in UTC is half past midnight on the 15th in Johannesburg.
        revenueCat.trial(u.id(), "GPA.1", Instant.parse("2027-03-14T22:30:00Z"), false);
        sync.ask(u.id(), Source.PLAY);
        assertThat(reminder.runOnce()).isZero();
        clock.set(Instant.parse("2027-03-12T15:29:00Z"));
        assertThat(reminder.runOnce()).isZero();
        clock.set(Instant.parse("2027-03-12T15:30:00Z"));

        mailer.failing = true;
        assertThat(reminder.runOnce()).isZero();
        mailer.failing = false;
        assertThat(reminder.runOnce()).isEqualTo(1);
        assertThat(reminder.runOnce()).isZero();

        assertThat(mailer.sent).singleElement().satisfies(m -> {
            assertThat(m.to()).isEqualTo(u.email());
            assertThat(m.subject()).isEqualTo("Your free week of Premium ends on Monday 15 March");
            assertThat(m.text()).contains("again each year until you cancel")
                    .contains("https://play.google.com/store/account/subscriptions?sku=premium&package=za.spoorsny.app")
                    .doesNotContain("R399");
        });
    }

    @Test
    void aReminderIsNeverLessThanTwoDaysBeforeAndWakesTheDatabaseOnce() throws Exception {
        for (int minutes = 0; minutes < 24 * 60; minutes += 170) { // a free week begun at any time of the round's day
            clean();
            User u = hiker("On trial " + minutes);
            assertThat(rounds.look()).isTrue();
            clock.set(now.plus(Duration.ofMinutes(minutes)));
            Instant end = clock.instant().plus(Duration.ofDays(7));
            revenueCat.trial(u.id(), "GPA.1", end, false);
            sync.ask(u.id(), Source.PLAY);
            int rounded = 0;
            while (mailer.sent.isEmpty()) {
                clock.advance(600);
                rounded += rounds.look() ? 1 : 0;
                assertThat(clock.instant()).isBefore(end.minus(Duration.ofDays(2)));
            }
            assertThat(clock.instant()).isAfterOrEqualTo(end.minus(TrialReminder.SEND_BEFORE));
            assertThat(rounded).isBetween(5, 6); // one a day, and at most one more for this
        }
    }

    @Test
    void nobodyElseIsReminded() throws Exception {
        Instant soon = now.plus(Duration.ofDays(1));
        User cancelled = hiker("Cancelled");
        sub(jdbc, cancelled.id(), Source.PLAY, Plan.YEARLY, SubState.CANCELLED, soon, null, true, false);
        User paid = hiker("Paid");
        sub(jdbc, paid.id(), Source.PLAY, SubState.ACTIVE, soon);
        User web = hiker("By card"); // plan 3 writes its own
        sub(jdbc, web.id(), Source.WEB, Plan.YEARLY, SubState.TRIAL, soon, null, true, false);
        User unconfirmed = hiker("Unconfirmed");
        jdbc.update("update app_user set email_verified = false where id = ?", unconfirmed.id());
        sub(jdbc, unconfirmed.id(), Source.PLAY, Plan.YEARLY, SubState.TRIAL, soon, null, true, false);
        assertThat(reminder.runOnce()).isZero();
        assertThat(mailer.sent).isEmpty();
    }

    @Test
    void aTestersFreeWeekOfMinutesIsRemindedStraightAway() throws Exception {
        User u = hiker("Licence tester");
        PremiumFixtures.grant(jdbc, u.id(), "TESTER", null);
        revenueCat.trial(u.id(), "GPA.1", now.plus(Duration.ofMinutes(3)), true);
        refresh(u).andExpect(status().isOk()).andExpect(jsonPath("$.premium").value(true));
        assertThat(mailer.sent).hasSize(1);
    }

    // ---- deleting the account

    private ResultActions delete(User u, String password) throws Exception {
        return api.postJson(u, "/api/v1/me/deletion", java.util.Map.of("password", password, "removeContributions", false));
    }

    @Test
    void deletingCancelsAtGooglePlayAndSaysSo() throws Exception {
        User u = hiker("Leaving");
        revenueCat.holds(u.id(), "GPA.1..2", now.plus(Duration.ofDays(100)));
        refresh(u).andExpect(status().isOk());
        revenueCat.asked.clear();

        delete(u, "not-my-password").andExpect(status().isForbidden());
        assertThat(revenueCat.asked).isEmpty();
        delete(u, "correct-horse").andExpect(status().isNoContent());

        // By the order number as RevenueCat gives it, the renewal's own ending included.
        assertThat(revenueCat.asked)
                .containsExactly("read " + u.id(), "cancel " + u.id() + " GPA.1..2", "forget " + u.id());
        assertThat(mailer.sent).singleElement().satisfies(m -> {
            assertThat(m.to()).isEqualTo(u.email());
            assertThat(m.subject()).isEqualTo("Your Spoorsny account is deleted");
            assertThat(m.text()).contains("We've asked Google Play to cancel it").contains("play.google.com/store/account/subscriptions");
        });
        // Kept for the accounts, with no name on it.
        assertThat(jdbc.queryForObject("select count(*) from subscription where user_id = ?", Integer.class, u.id())).isEqualTo(1);
    }

    @Test
    void whenItCannotBeCancelledTheHikerAndTheOwnerAreTold() throws Exception {
        User u = hiker("Leaving");
        revenueCat.holds(u.id(), "GPA.1..5", now.plus(Duration.ofDays(100)));
        refresh(u).andExpect(status().isOk());
        revenueCat.cannotCancel = true;
        revenueCat.asked.clear();

        delete(u, "correct-horse").andExpect(status().isNoContent());

        // Its record is kept to find it by.
        assertThat(revenueCat.asked).containsExactly("read " + u.id(), "cancel " + u.id() + " GPA.1..5");
        assertThat(mailer.sent).hasSize(2);
        assertThat(mailer.sent.get(0).subject()).isEqualTo(PlayFarewell.OWNER_SUBJECT);
        assertThat(mailer.sent.get(0).text()).contains("GPA.1..5").doesNotContain(u.email());
        assertThat(mailer.sent.get(1).to()).isEqualTo(u.email());
        assertThat(mailer.sent.get(1).text()).contains("deleting your account did not cancel it");
    }

    @Test
    void oneAlreadyCancelledIsLeftToRunOutAndNothingIsEmailed() throws Exception {
        User u = hiker("Leaving");
        sub(jdbc, u.id(), Source.PLAY, SubState.CANCELLED, now.plus(Duration.ofDays(9)));
        delete(u, "correct-horse").andExpect(status().isNoContent());
        assertThat(revenueCat.asked).containsExactly("read " + u.id(), "forget " + u.id());
        assertThat(mailer.sent).isEmpty();
    }

    @Test
    void oneOnlyRevenueCatKnowsOfIsCancelledToo() throws Exception {
        User u = hiker("Bought while we were down");
        revenueCat.holds(u.id(), "GPA.7", now.plus(Duration.ofDays(100)));
        delete(u, "correct-horse").andExpect(status().isNoContent());
        assertThat(revenueCat.asked)
                .containsExactly("read " + u.id(), "cancel " + u.id() + " GPA.7", "forget " + u.id());
        assertThat(mailer.sent).singleElement().satisfies(m -> {
            assertThat(m.to()).isEqualTo(u.email());
            assertThat(m.text()).contains("We've asked Google Play to cancel it");
        });
    }

    @Test
    void oneSubscribedToAgainWithoutOurHearingIsCancelledToo() throws Exception {
        User u = hiker("Resubscribed");
        sub(jdbc, u.id(), Source.PLAY, SubState.CANCELLED, now.plus(Duration.ofDays(9)));
        revenueCat.holds(u.id(), "GPA.8", now.plus(Duration.ofDays(374)));
        delete(u, "correct-horse").andExpect(status().isNoContent());
        assertThat(revenueCat.asked).contains("cancel " + u.id() + " GPA.8");
        assertThat(mailer.sent).hasSize(1);
    }

    @Test
    void whenRevenueCatCannotBeReadAndWeKnowOfOneBothAreTold() throws Exception {
        User u = hiker("Leaving");
        revenueCat.holds(u.id(), "GPA.1", now.plus(Duration.ofDays(100)));
        refresh(u).andExpect(status().isOk());
        revenueCat.asked.clear();
        revenueCat.failing = true;
        delete(u, "correct-horse").andExpect(status().isNoContent());
        assertThat(revenueCat.asked).containsExactly("read " + u.id());
        assertThat(mailer.sent).hasSize(2);
        assertThat(mailer.sent.get(0).subject()).isEqualTo(PlayFarewell.OWNER_SUBJECT);
        assertThat(mailer.sent.get(0).text()).contains("GPA.1");
        assertThat(mailer.sent.get(1).text()).contains("deleting your account did not cancel it");
    }

    @Test
    void whenRevenueCatCannotBeReadAndWeKnowOfNoneTheOwnerIsToldAndTheRecordKept() throws Exception {
        User u = hiker("Leaving");
        revenueCat.failing = true;
        delete(u, "correct-horse").andExpect(status().isNoContent());
        assertThat(revenueCat.asked).containsExactly("read " + u.id());
        assertThat(mailer.sent).singleElement().satisfies(m -> {
            assertThat(m.to()).isNotEqualTo(u.email());
            assertThat(m.text()).contains(u.id().toString()).doesNotContain(u.email());
        });
    }

    @Test
    void whatCouldNotBeFinishedIsTriedAgainUntilItIs() throws Exception {
        User u = hiker("Leaving");
        revenueCat.holds(u.id(), "GPA.1", now.plus(Duration.ofDays(100)));
        revenueCat.failing = true;
        delete(u, "correct-horse").andExpect(status().isNoContent());
        mailer.sent.clear();
        farewell.retry();
        assertThat(mailer.sent).isEmpty();

        revenueCat.failing = false;
        revenueCat.cannotForget = true;
        revenueCat.asked.clear();
        farewell.retry();
        assertThat(revenueCat.asked)
                .containsExactly("read " + u.id(), "cancel " + u.id() + " GPA.1", "forget " + u.id());
        assertThat(mailer.sent).singleElement()
                .satisfies(m -> assertThat(m.subject()).isEqualTo(PlayFarewell.OWNER_DONE_SUBJECT));

        revenueCat.held.clear();
        revenueCat.cannotForget = false;
        farewell.retry();
        revenueCat.asked.clear();
        farewell.retry();
        assertThat(revenueCat.asked).isEmpty();
        assertThat(mailer.sent).hasSize(1);
    }

    private void aDayLaterRetried() {
        clock.advance(Duration.ofDays(1).toSeconds());
        farewell.retry();
    }

    /** The owner hears once of an order that cannot be cancelled, and once more when a week has gone by. */
    private void theOwnerHearsOfTheOrderOnceAndAWeekLaterOnceMore(User u) {
        revenueCat.holds(u.id(), "GPA.1..5", now.plus(Duration.ofDays(100)));
        revenueCat.cannotCancel = true;
        mailer.sent.clear();
        aDayLaterRetried();
        assertThat(mailer.sent).singleElement().satisfies(m -> {
            assertThat(m.subject()).isEqualTo(PlayFarewell.OWNER_SUBJECT);
            assertThat(m.text()).contains("GPA.1..5").contains(u.id().toString());
        });
        // It renews meanwhile: the same order, with another ending.
        revenueCat.holds(u.id(), "GPA.1..6", now.plus(Duration.ofDays(130)));
        for (int day = 2; day <= 6; day++) {
            aDayLaterRetried();
        }
        assertThat(mailer.sent).hasSize(1);
        assertThat(revenueCat.asked).endsWith("read " + u.id(), "cancel " + u.id() + " GPA.1..6");

        aDayLaterRetried();
        assertThat(mailer.sent).hasSize(2);
        assertThat(mailer.sent.get(1).subject()).isEqualTo(PlayFarewell.OWNER_STUCK_SUBJECT);
        assertThat(mailer.sent.get(1).text()).contains("GPA.1..6").contains(u.id().toString());
        aDayLaterRetried();
        aDayLaterRetried();
        assertThat(mailer.sent).hasSize(2);

        revenueCat.cannotCancel = false;
        aDayLaterRetried();
        assertThat(mailer.sent).hasSize(3);
        assertThat(mailer.sent.get(2).subject()).isEqualTo(PlayFarewell.OWNER_DONE_SUBJECT);
        assertThat(jdbc.queryForObject("select count(*) from billing_event where user_id = ?", Integer.class, u.id()))
                .isZero();
    }

    @Test
    void anOrderFirstFoundByARetryIsReported() throws Exception {
        User u = hiker("Unknown at the time");
        revenueCat.failing = true;
        delete(u, "correct-horse").andExpect(status().isNoContent());
        assertThat(mailer.sent).singleElement().satisfies(m -> assertThat(m.text()).contains("We know of none"));
        revenueCat.failing = false;
        theOwnerHearsOfTheOrderOnceAndAWeekLaterOnceMore(u);
    }

    @Test
    void anOrderTheServerStoppedBeforeTryingIsReported() throws Exception {
        User u = hiker("Mid-deploy");
        revenueCat.stopped = true;
        delete(u, "correct-horse"); // deleted, whatever was answered
        assertThat(jdbc.queryForObject("select deleted_at is not null from app_user where id = ?", Boolean.class, u.id()))
                .isTrue();
        assertThat(mailer.sent).isEmpty();
        revenueCat.stopped = false;
        theOwnerHearsOfTheOrderOnceAndAWeekLaterOnceMore(u);
    }

    @Test
    void anOrderAlreadyReportedAtTheDeletionIsNotReportedAgain() throws Exception {
        User u = hiker("Reported");
        revenueCat.holds(u.id(), "GPA.1..5", now.plus(Duration.ofDays(100)));
        refresh(u).andExpect(status().isOk());
        revenueCat.failing = true; // told by the order number we know, which has no ending
        delete(u, "correct-horse").andExpect(status().isNoContent());
        mailer.sent.clear();
        revenueCat.failing = false;
        revenueCat.cannotCancel = true;
        aDayLaterRetried();
        assertThat(mailer.sent).isEmpty();
    }

    @Test
    void anOrderWhoseReportCouldNotBeSentIsReportedTheNextDay() throws Exception {
        User u = hiker("No mail");
        revenueCat.holds(u.id(), "GPA.1", now.plus(Duration.ofDays(100)));
        revenueCat.cannotCancel = true;
        mailer.failing = true;
        delete(u, "correct-horse").andExpect(status().isNoContent());
        mailer.failing = false;
        mailer.sent.clear();
        aDayLaterRetried();
        assertThat(mailer.sent).singleElement().satisfies(m -> assertThat(m.text()).contains("GPA.1"));
    }

    @Test
    void aWeekOfNotBeingAbleToAskIsReportedOnce() throws Exception {
        User u = hiker("Unreachable");
        revenueCat.failing = true;
        delete(u, "correct-horse").andExpect(status().isNoContent());
        mailer.sent.clear();
        for (int day = 1; day <= 6; day++) {
            aDayLaterRetried();
        }
        assertThat(mailer.sent).isEmpty();
        aDayLaterRetried();
        aDayLaterRetried();
        assertThat(mailer.sent).singleElement()
                .satisfies(m -> assertThat(m.subject()).isEqualTo(PlayFarewell.OWNER_STUCK_SUBJECT));
    }
}
