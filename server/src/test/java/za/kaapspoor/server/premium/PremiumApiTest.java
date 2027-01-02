package za.kaapspoor.server.premium;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static za.kaapspoor.server.premium.PremiumFixtures.at;
import static za.kaapspoor.server.premium.PremiumFixtures.grant;
import static za.kaapspoor.server.premium.PremiumFixtures.sub;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Duration;
import java.time.Instant;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.mail.RecordingMailerConfig;
import za.kaapspoor.server.premium.PremiumApi.User;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, RecordingMailerConfig.class, FakeCashier.Config.class})
@ActiveProfiles("test")
@TestPropertySource(properties = "kaapspoor.premium.mode=ON")
class PremiumApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;

    private PremiumApi api;
    private Instant now;

    @BeforeEach
    void clean() {
        clock.reset();
        TestData.wipe(jdbc);
        api = new PremiumApi(mvc, json, jdbc);
        now = clock.instant();
    }

    @Test
    void signedOutIs401() throws Exception {
        mvc.perform(get("/api/v1/me/premium")).andExpect(status().isUnauthorized());
    }

    @Test
    void aDeletedAccountIs401() throws Exception {
        User u = api.user("Gone");
        jdbc.update("update app_user set deleted_at = now() where id = ?", u.id());
        api.premium(u).andExpect(status().isUnauthorized());
    }

    @Test
    void aNewAccountIsFreeWithFreeLimits() throws Exception {
        User u = api.user("New");
        api.premium(u).andExpect(status().isOk())
                .andExpect(jsonPath("$.premium").value(false))
                .andExpect(jsonPath("$.until").doesNotExist())
                .andExpect(jsonPath("$.state").doesNotExist())
                .andExpect(jsonPath("$.willRenew").value(false))
                .andExpect(jsonPath("$.trial").value(false))
                .andExpect(jsonPath("$.foundingTester").value(false))
                .andExpect(jsonPath("$.trialAvailable").value(true))
                .andExpect(jsonPath("$.freeRegionGroup").doesNotExist())
                .andExpect(jsonPath("$.freeRegionChangeFrom").doesNotExist())
                .andExpect(jsonPath("$.limits.photosPerHike").value(20))
                .andExpect(jsonPath("$.limits.photoBytes").value(500_000_000L))
                .andExpect(jsonPath("$.asOf").value(now.toString()));
    }

    @Test
    void aSubscriberSeesTheirPlan() throws Exception {
        User u = api.user("Subscriber");
        Instant end = now.plus(Duration.ofDays(200));
        sub(jdbc, u.id(), Source.WEB, SubState.ACTIVE, end);

        JsonNode n = api.premiumOf(u);
        assertThat(n.get("premium").asBoolean()).isTrue();
        assertThat(n.get("plan").asText()).isEqualTo("YEARLY");
        assertThat(n.get("source").asText()).isEqualTo("WEB");
        assertThat(n.get("state").asText()).isEqualTo("ACTIVE");
        assertThat(Instant.parse(n.get("until").asText())).isEqualTo(end);
        assertThat(n.get("willRenew").asBoolean()).isTrue();
        assertThat(n.get("limits").get("photosPerHike").asInt()).isEqualTo(100);
        assertThat(n.get("limits").get("photoBytes").asLong()).isEqualTo(5_000_000_000L);
    }

    @Test
    void canBuyIsFalseWithALiveSubscription() throws Exception {
        User active = api.user("Active");
        sub(jdbc, active.id(), Source.PLAY, SubState.ACTIVE, now.plus(Duration.ofDays(20)));
        assertThat(api.premiumOf(active).get("canBuy").asBoolean()).isFalse();

        User held = api.user("On hold");
        sub(jdbc, held.id(), Source.PLAY, SubState.ON_HOLD, now.minus(Duration.ofDays(3)));
        JsonNode n = api.premiumOf(held);
        assertThat(n.get("premium").asBoolean()).isFalse();
        assertThat(n.get("canBuy").asBoolean()).isFalse();
        assertThat(n.get("state").asText()).isEqualTo("ON_HOLD");
        assertThat(n.get("source").asText()).isEqualTo("PLAY");

        jdbc.update("update subscription set state = 'EXPIRED' where user_id = ?", held.id());
        assertThat(api.premiumOf(held).get("canBuy").asBoolean()).isTrue();
    }

    @Test
    void canBuyIsTrueForAnyoneWhenTheModeIsOn() throws Exception {
        User ordinary = api.user("Ordinary");
        User tester = api.user("Tester");
        jdbc.update("update app_user set founding_tester = true where id = ?", tester.id());

        assertThat(api.premiumOf(ordinary).get("canBuy").asBoolean()).isTrue();
        assertThat(api.premiumOf(tester).get("canBuy").asBoolean()).isTrue();
        assertThat(api.premiumOf(tester).get("foundingTester").asBoolean()).isTrue();
    }

    @Test
    void aGrantGivesPremiumWithNoPlanAndStillLetsThemBuy() throws Exception {
        User u = api.user("Granted");
        grant(jdbc, u.id(), "SUPPORT", null);
        JsonNode n = api.premiumOf(u);
        assertThat(n.get("premium").asBoolean()).isTrue();
        assertThat(n.hasNonNull("until")).isFalse();
        assertThat(n.hasNonNull("plan")).isFalse();
        assertThat(n.get("canBuy").asBoolean()).isTrue();
        assertThat(n.get("limits").get("photosPerHike").asInt()).isEqualTo(100);
    }

    @Test
    void trialAvailableGoesFalseOnceUsed() throws Exception {
        User u = api.user("Trial");
        assertThat(api.premiumOf(u).get("trialAvailable").asBoolean()).isTrue();
        jdbc.update("update app_user set trial_used_at = ? where id = ?", at(now), u.id());
        assertThat(api.premiumOf(u).get("trialAvailable").asBoolean()).isFalse();
    }

    @Test
    void freeRegionChangeFromIsThirtyDaysOn() throws Exception {
        User u = api.user("Free map");
        jdbc.update("update app_user set free_region_group = 'drakensberg', free_region_chosen_at = ? where id = ?",
                at(now), u.id());
        JsonNode n = api.premiumOf(u);
        assertThat(n.get("freeRegionGroup").asText()).isEqualTo("drakensberg");
        assertThat(Instant.parse(n.get("freeRegionChangeFrom").asText())).isEqualTo(now.plus(Duration.ofDays(30)));
    }

    @Test
    void oneAccountNeverSeesAnothers() throws Exception {
        User payer = api.user("Payer");
        User other = api.user("Other");
        sub(jdbc, payer.id(), Source.WEB, SubState.ACTIVE, now.plus(Duration.ofDays(20)));
        grant(jdbc, payer.id(), "OWNER", null);

        JsonNode n = api.premiumOf(other);
        assertThat(n.get("premium").asBoolean()).isFalse();
        assertThat(n.hasNonNull("source")).isFalse();
        assertThat(n.get("canBuy").asBoolean()).isTrue();
        assertThat(api.premiumOf(payer).get("premium").asBoolean()).isTrue();
    }

    @Test
    void theRecordHoldsEverythingKeptAboutTheAccountAndNobodyElses() throws Exception {
        User u = api.user("Thandi");
        User other = api.user("Other");
        String reference = sub(jdbc, u.id(), Source.PLAY, SubState.ACTIVE, now.plus(Duration.ofDays(30)));
        sub(jdbc, other.id(), Source.WEB, SubState.ACTIVE, now.plus(Duration.ofDays(30)));
        grant(jdbc, other.id(), "OWNER", null);
        jdbc.update("insert into premium_grant (id, user_id, reason, ends_at, note, granted_by, created_at, revoked_at)"
                        + " values (gen_random_uuid(), ?, 'SUPPORT', ?, 'Lost a week', ?, ?, ?)",
                u.id(), at(now.plus(Duration.ofDays(9))), other.id(), at(now), at(now));
        jdbc.update("insert into tester_code (code, label, max_uses, expires_at, grant_ends_at, created_at)"
                + " values ('ABCDEFGHJK', 'Club', 5, ?, ?, ?)", at(now), at(now), at(now));
        jdbc.update("insert into tester_code_use (code, user_id, used_at) values ('ABCDEFGHJK', ?, ?)", u.id(), at(now));
        jdbc.update("insert into billing_event (source, event_id, type, user_id, received_at)"
                + " values ('PLAY', 'evt-1', 'RENEWAL', ?, ?), ('WEB', 'evt-2', 'charge', ?, ?)",
                u.id(), at(now), other.id(), at(now));
        jdbc.update("update app_user set founding_tester = true, trial_used_at = ?, free_region_group = 'drakensberg',"
                + " free_region_chosen_at = ?, show_supporter_badge = false where id = ?", at(now), at(now), u.id());

        String body = record(u).andExpect(status().isOk())
                .andExpect(jsonPath("$.foundingTester").value(true))
                .andExpect(jsonPath("$.trialUsedAt").exists())
                .andExpect(jsonPath("$.freeRegionGroup").value("drakensberg"))
                .andExpect(jsonPath("$.freeRegionChosenAt").exists())
                .andExpect(jsonPath("$.showSupporterBadge").value(false))
                .andExpect(jsonPath("$.subscriptions.length()").value(1))
                .andExpect(jsonPath("$.subscriptions[0].source").value("PLAY"))
                .andExpect(jsonPath("$.subscriptions[0].referenceEnd").value(reference.substring(reference.length() - 6)))
                .andExpect(jsonPath("$.grants.length()").value(1))
                .andExpect(jsonPath("$.grants[0].note").value("Lost a week"))
                .andExpect(jsonPath("$.testerCodes[0].code").value("ABCDEFGHJK"))
                .andExpect(jsonPath("$.billingEvents.length()").value(1))
                .andExpect(jsonPath("$.billingEvents[0].type").value("RENEWAL"))
                .andReturn().getResponse().getContentAsString();
        // Not the whole reference, and not who gave the grant.
        assertThat(body).doesNotContain(reference).doesNotContain(other.id().toString());
    }

    /** A column added to a premium table later must be put in the record, or be named here as left out on purpose. */
    @Test
    void everyPremiumColumnIsInTheRecordOrLeftOutOnPurpose() {
        assertThat(jdbc.queryForList("select table_name || '.' || column_name from information_schema.columns"
                + " where table_name in ('subscription', 'premium_grant', 'billing_event', 'tester_code_use')"
                + " and column_name not in ('id', 'user_id')", String.class)).containsExactlyInAnyOrder(
                "subscription.source", "subscription.plan", "subscription.state", "subscription.period_end",
                "subscription.will_renew", "subscription.trial", "subscription.grace_ends_at", "subscription.sandbox",
                "subscription.started_at", "subscription.reference",
                "premium_grant.reason", "premium_grant.ends_at", "premium_grant.note", "premium_grant.created_at",
                "premium_grant.revoked_at",
                "billing_event.source", "billing_event.type", "billing_event.received_at",
                "tester_code_use.code", "tester_code_use.used_at",
                // Left out: the server's own housekeeping, and who gave the grant.
                "subscription.duplicate", "subscription.updated_at", "subscription.checked_at",
                "billing_event.event_id", "premium_grant.granted_by");
    }

    @Test
    void theRecordIsOnlyForTheSignedInAndTheLiving() throws Exception {
        mvc.perform(get("/api/v1/me/premium/record")).andExpect(status().isUnauthorized());
        User u = api.user("Gone");
        record(u).andExpect(status().isOk()).andExpect(jsonPath("$.subscriptions").isEmpty())
                .andExpect(jsonPath("$.showSupporterBadge").value(true));
        jdbc.update("update app_user set deleted_at = now() where id = ?", u.id());
        record(u).andExpect(status().isUnauthorized());
    }

    /** Premium that is not paid for is never told to another member, not even a friend. Paid, the badge says so: SupporterBadgeApiTest. */
    @Test
    void noOtherMemberIsToldWhoHasPremium() throws Exception {
        User payer = api.user("Payer Person");
        User friend = api.user("Friend Person");
        sub(jdbc, payer.id(), Source.PLAY, Plan.YEARLY, SubState.TRIAL, now.plus(Duration.ofDays(7)), null, true, false);
        grant(jdbc, payer.id(), "TESTER", null);
        jdbc.update("update app_user set founding_tester = true, searchable = true, email_verified = true where id in (?, ?)",
                payer.id(), friend.id());
        jdbc.update("insert into friendship (user_a, user_b, created_at) values (least(?::uuid, ?::uuid), greatest(?::uuid, ?::uuid), now())",
                payer.id(), friend.id(), payer.id(), friend.id());
        for (String path : new String[] {"/api/v1/people/" + payer.id() + "/profile", "/api/v1/friends",
                "/api/v1/people/search?q=Payer"}) {
            String body = mvc.perform(get(path).header("Authorization", friend.auth())).andExpect(status().isOk())
                    .andReturn().getResponse().getContentAsString();
            assertThat(body).as(path).contains("Payer Person")
                    .doesNotContainIgnoringCase("premium").doesNotContainIgnoringCase("supporter")
                    .doesNotContainIgnoringCase("tester").doesNotContainIgnoringCase("subscri");
        }
    }

    private org.springframework.test.web.servlet.ResultActions record(User u) throws Exception {
        return mvc.perform(get("/api/v1/me/premium/record").header("Authorization", u.auth()));
    }
}
