package za.kaapspoor.server.premium;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static za.kaapspoor.server.premium.PremiumFixtures.grant;
import static za.kaapspoor.server.premium.PremiumFixtures.sub;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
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
import za.kaapspoor.server.photo.PhotoFixtures;
import za.kaapspoor.server.premium.PremiumApi.User;

/** The mark beside a supporter's name: only for a subscription that is paid for, only while it lasts, only if they want it. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, RecordingMailerConfig.class, FakeCashier.Config.class})
@ActiveProfiles("test")
@TestPropertySource(properties = "kaapspoor.premium.mode=ON")
class SupporterBadgeApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;

    private PremiumApi api;
    private User payer;
    private User friend;
    private String comments;
    private Instant later;

    @BeforeEach
    void clean() throws Exception {
        clock.reset();
        TestData.wipe(jdbc);
        api = new PremiumApi(mvc, json, jdbc);
        later = clock.instant().plus(Duration.ofDays(30));
        payer = api.user("Payer Person");
        friend = api.user("Friend Person");
        jdbc.update("update app_user set searchable = true, email_verified = true");
        befriend(payer, friend);
        UUID hike = new PhotoFixtures(mvc, json, jdbc, null).hike(friend.token(), "FRIENDS", clock.instant());
        comments = "/api/v1/hikes/" + hike + "/comments";
        api.postJson(payer, comments, Map.of("body", "Lovely day")).andExpect(status().is2xxSuccessful());
    }

    private void befriend(User a, User b) {
        jdbc.update("insert into friendship (user_a, user_b, created_at)"
                + " values (least(?::uuid, ?::uuid), greatest(?::uuid, ?::uuid), now())", a.id(), b.id(), a.id(), b.id());
    }

    private JsonNode as(User u, String path) throws Exception {
        return json.readTree(mvc.perform(get(path).header("Authorization", u.auth())).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
    }

    private ResultActions show(User u, String body) throws Exception {
        return mvc.perform(put("/api/v1/me/premium/supporter-badge").header("Authorization", u.auth())
                .contentType(MediaType.APPLICATION_JSON).content(body));
    }

    /** What the friend is given of the payer in the three places, and what the payer is given of themselves. */
    private void expectBadge(boolean shown) throws Exception {
        Map<String, JsonNode> people = Map.of(
                "profile", as(friend, "/api/v1/people/" + payer.id() + "/profile").get("person"),
                "friends list", as(friend, "/api/v1/friends").get("friends").get(0),
                "comment", as(friend, comments).get(0).get("person"),
                "own profile", as(payer, "/api/v1/people/" + payer.id() + "/profile").get("person"),
                "own comment", as(payer, comments).get(0).get("person"));
        people.forEach((where, person) -> {
            assertThat(person.get("displayName").asText()).as(where).isEqualTo("Payer Person");
            if (shown) {
                assertThat(person.path("supporter").asBoolean()).as(where).isTrue();
            } else {
                assertThat(person.has("supporter")).as(where).isFalse();
            }
        });
    }

    @Test
    void aPaidSubscriptionFromEitherSideShowsIt() throws Exception {
        expectBadge(false);
        for (Source source : Source.values()) {
            sub(jdbc, payer.id(), source, SubState.ACTIVE, later);
            expectBadge(true);
            jdbc.update("delete from subscription");
        }
        // Cancelled but paid up to a day still to come, and a payment that is being tried again: still premium.
        sub(jdbc, payer.id(), Source.PLAY, SubState.CANCELLED, later);
        expectBadge(true);
        jdbc.update("update subscription set state = 'GRACE', grace_ends_at = period_end");
        expectBadge(true);
    }

    @Test
    void nothingUnpaidShowsIt() throws Exception {
        for (String reason : new String[] {"TESTER", "SUPPORT", "OWNER"}) {
            grant(jdbc, payer.id(), reason, null);
            expectBadge(false);
        }
        jdbc.update("update app_user set founding_tester = true, role = 'ADMIN' where id = ?", payer.id());
        expectBadge(false);
        // The tester grant above makes a test purchase count as premium. Nobody paid for it.
        sub(jdbc, payer.id(), Source.PLAY, Plan.YEARLY, SubState.ACTIVE, later, null, false, true);
        assertThat(api.premiumOf(payer).get("premium").asBoolean()).isTrue();
        expectBadge(false);
        assertThat(api.premiumOf(payer).has("supporterBadge")).isFalse();
        // A free week, cancelled or not.
        sub(jdbc, payer.id(), Source.PLAY, Plan.YEARLY, SubState.TRIAL, later, null, true, false);
        expectBadge(false);
        jdbc.update("update subscription set state = 'CANCELLED'");
        expectBadge(false);
    }

    @Test
    void itGoesWhenPremiumEnds() throws Exception {
        sub(jdbc, payer.id(), Source.PLAY, SubState.ACTIVE, later);
        for (String state : new String[] {"ON_HOLD", "EXPIRED", "REVOKED"}) {
            jdbc.update("update subscription set state = ?", state);
            expectBadge(false);
        }
        jdbc.update("update subscription set state = 'CANCELLED', period_end = ?",
                PremiumFixtures.at(clock.instant().minusSeconds(1)));
        expectBadge(false);
    }

    @Test
    void theSwitchHidesItAndShowsItAgain() throws Exception {
        sub(jdbc, payer.id(), Source.PLAY, SubState.ACTIVE, later);
        assertThat(api.premiumOf(payer).get("supporterBadge").asBoolean()).isTrue();

        JsonNode off = api.read(show(payer, "{\"show\": false}").andExpect(status().isOk()));
        assertThat(off.get("supporterBadge").asBoolean(true)).isFalse();
        expectBadge(false);

        show(payer, "{\"show\": true}").andExpect(status().isOk());
        expectBadge(true);
    }

    @Test
    void theSwitchIsOfferedOnlyToASubscriberWhoPaysAndChangesOnlyTheirOwn() throws Exception {
        assertThat(api.premiumOf(payer).has("supporterBadge")).isFalse();
        sub(jdbc, payer.id(), Source.PLAY, SubState.ACTIVE, later);
        show(friend, "{\"show\": false}").andExpect(status().isOk());
        expectBadge(true);
        show(payer, "{}").andExpect(status().isBadRequest());
        mvc.perform(put("/api/v1/me/premium/supporter-badge").contentType(MediaType.APPLICATION_JSON)
                .content("{\"show\": true}")).andExpect(status().isUnauthorized());
        expectBadge(true);
    }

    /** The mark is all that anyone else is told, and only in the three places. */
    @Test
    void nothingElseIsToldAndNowhereElse() throws Exception {
        sub(jdbc, payer.id(), Source.PLAY, SubState.ACTIVE, later);
        for (String path : new String[] {"/api/v1/people/" + payer.id() + "/profile", "/api/v1/friends", comments}) {
            assertThat(as(friend, path).toString()).as(path)
                    .doesNotContainIgnoringCase("premium").doesNotContainIgnoringCase("subscri")
                    .doesNotContainIgnoringCase("yearly").doesNotContain("PLAY");
        }
        assertThat(as(friend, "/api/v1/people/search?q=Payer").toString())
                .contains("Payer Person").doesNotContain("supporter");
        // Somebody asked sees nothing of it change on a person who has not answered.
        User stranger = api.user("Stranger Person");
        jdbc.update("update app_user set email_verified = true where id = ?", stranger.id());
        api.postJson(stranger, "/api/v1/friends/requests", Map.of("userId", payer.id().toString()))
                .andExpect(status().is2xxSuccessful());
        assertThat(as(stranger, "/api/v1/friends").toString()).contains("Payer Person").doesNotContain("supporter");
    }
}
