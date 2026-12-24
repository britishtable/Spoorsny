package za.kaapspoor.server.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static za.kaapspoor.server.auth.TestIdTokens.APPLE_ISSUER;
import static za.kaapspoor.server.auth.TestIdTokens.GOOGLE_AUDIENCE;
import static za.kaapspoor.server.auth.TestIdTokens.GOOGLE_ISSUER;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.nimbusds.jose.JWSAlgorithm;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.stream.Collectors;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, OidcAuthFlowTest.TestKeys.class})
@ActiveProfiles("test")
class OidcAuthFlowTest {

    /** Swaps only the key source; issuer, audience and timestamp validation are the production factory's. */
    @TestConfiguration(proxyBeanMethods = false)
    static class TestKeys {
        @Bean
        @Primary
        IdTokenVerifier testIdTokenVerifier(OidcProperties properties, Clock clock) {
            return new IdTokenVerifier(properties, clock, provider -> TestIdTokens.jwkSource());
        }
    }

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired OidcProperties properties;
    @Autowired OidcAuthService oidcAuth;

    @BeforeEach
    void clean() {
        TestData.wipe(jdbc);
    }

    private static Instant now() {
        return Instant.now();
    }

    private static String google(String subject, String email, boolean verified, String name) {
        return TestIdTokens.sign(GOOGLE_ISSUER, GOOGLE_AUDIENCE, subject, email, verified, name,
                now(), now().plus(Duration.ofMinutes(5)));
    }

    private MvcResult oidc(String provider, String idToken, String displayName) throws Exception {
        return oidc(provider, idToken, displayName, provider.equals("APPLE") ? TestIdTokens.NONCE : null);
    }

    private MvcResult oidc(String provider, String idToken, String displayName, String nonce) throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("provider", provider);
        body.put("idToken", idToken);
        if (displayName != null) {
            body.put("displayName", displayName);
        }
        if (nonce != null) {
            body.put("nonce", nonce);
        }
        return mvc.perform(post("/api/v1/auth/oidc")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(body)))
                .andReturn();
    }

    private JsonNode body(MvcResult r) throws Exception {
        return json.readTree(r.getResponse().getContentAsString());
    }

    private JsonNode me(MvcResult signIn) throws Exception {
        String access = body(signIn).get("accessToken").asText();
        return body(mvc.perform(get("/api/v1/me").header("Authorization", "Bearer " + access)).andReturn());
    }

    @Test
    void newGoogleUserIs201AndRepeatIs200SameUser() throws Exception {
        MvcResult first = oidc("GOOGLE", google("g-1", "thandi@example.com", true, "Thandi M"), null);
        assertThat(first.getResponse().getStatus()).isEqualTo(201);
        JsonNode firstMe = me(first);
        assertThat(firstMe.get("displayName").asText()).isEqualTo("Thandi M");
        assertThat(firstMe.get("email").asText()).isEqualTo("thandi@example.com");

        MvcResult again = oidc("GOOGLE", google("g-1", "thandi@example.com", true, "Thandi M"), null);
        assertThat(again.getResponse().getStatus()).isEqualTo(200);
        assertThat(me(again).get("id").asText()).isEqualTo(firstMe.get("id").asText());
    }

    @Test
    void wrongAudienceIs401() throws Exception {
        String token = TestIdTokens.sign(GOOGLE_ISSUER, "someone-elses-client", "g-1", null, false, null,
                now(), now().plus(Duration.ofMinutes(5)));
        assertThat(oidc("GOOGLE", token, null).getResponse().getStatus()).isEqualTo(401);
    }

    @Test
    void expiredTokenIs401() throws Exception {
        // Expired by more than the 60 s clock skew.
        String token = TestIdTokens.sign(GOOGLE_ISSUER, GOOGLE_AUDIENCE, "g-1", null, false, null,
                now().minus(Duration.ofMinutes(10)), now().minus(Duration.ofSeconds(90)));
        assertThat(oidc("GOOGLE", token, null).getResponse().getStatus()).isEqualTo(401);
    }

    @Test
    void iatSlightlyInFutureAccepted() throws Exception {
        String token = TestIdTokens.sign(GOOGLE_ISSUER, GOOGLE_AUDIENCE, "g-1", null, false, "Sam",
                now().plusSeconds(30), now().plus(Duration.ofMinutes(5)));
        assertThat(oidc("GOOGLE", token, null).getResponse().getStatus()).isEqualTo(201);
    }

    @Test
    void wrongIssuerIs401() throws Exception {
        // A valid Apple token presented as Google: right key, wrong issuer and audience for the provider.
        String token = TestIdTokens.sign(APPLE_ISSUER, GOOGLE_AUDIENCE, "g-1", null, false, null,
                now(), now().plus(Duration.ofMinutes(5)));
        assertThat(oidc("GOOGLE", token, null).getResponse().getStatus()).isEqualTo(401);
    }

    @Test
    void unknownKeyIs401() throws Exception {
        String token = TestIdTokens.sign(TestIdTokens.OTHER_KEY, JWSAlgorithm.RS256, GOOGLE_ISSUER,
                GOOGLE_AUDIENCE, "g-1", null, false, null, now(), now().plus(Duration.ofMinutes(5)));
        assertThat(oidc("GOOGLE", token, null).getResponse().getStatus()).isEqualTo(401);
    }

    @Test
    void algorithmOtherThanRs256Is401() throws Exception {
        String token = TestIdTokens.sign(TestIdTokens.KEY, JWSAlgorithm.RS512, GOOGLE_ISSUER,
                GOOGLE_AUDIENCE, "g-1", null, false, null, now(), now().plus(Duration.ofMinutes(5)));
        assertThat(oidc("GOOGLE", token, null).getResponse().getStatus()).isEqualTo(401);
    }

    @Test
    void garbageTokenIs401() throws Exception {
        assertThat(oidc("GOOGLE", "not.a.jwt", null).getResponse().getStatus()).isEqualTo(401);
    }

    @Test
    void emptyAudienceListRejectsEveryToken() {
        OidcProperties.Provider google = properties.google();
        OidcProperties noAudiences = new OidcProperties(
                new OidcProperties.Provider(google.issuers(), google.jwksUri(), List.of()), properties.apple());
        IdTokenVerifier verifier =
                new IdTokenVerifier(noAudiences, Clock.systemUTC(), provider -> TestIdTokens.jwkSource());
        assertThatThrownBy(() -> verifier.verify(OidcProvider.GOOGLE, google("g-1", null, false, null), null))
                .isInstanceOf(InvalidTokenException.class);
    }

    @Test
    void verifiedEmailLinksToPasswordAccount() throws Exception {
        String passwordUserId = registerSam();
        MvcResult r = oidc("GOOGLE", google("g-sam", "Sam@example.com", true, "Sam G"), null);
        assertThat(r.getResponse().getStatus()).isEqualTo(200);
        JsonNode me = me(r);
        assertThat(me.get("id").asText()).isEqualTo(passwordUserId);
        assertThat(me.get("displayName").asText()).isEqualTo("Sam G"); // claimed (never verified): the provider's name replaces the registrant's
        assertThat(jdbc.queryForObject("select count(*) from app_user", Integer.class)).isEqualTo(1);
    }

    @Test
    void linkToUnverifiedPasswordAccountLocksOutPriorCredentials() throws Exception {
        MvcResult registered = mvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of(
                                "email", "sam@example.com", "password", "correct-horse", "displayName", "Sam"))))
                .andReturn();
        String priorRefresh = body(registered).get("refreshToken").asText();
        String passwordUserId = me(registered).get("id").asText();

        MvcResult google = oidc("GOOGLE", google("g-sam", "sam@example.com", true, "Sam G"), null);
        assertThat(google.getResponse().getStatus()).isEqualTo(200);

        assertThat(refresh(priorRefresh).getResponse().getStatus()).isEqualTo(401);
        MvcResult login = mvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("email", "sam@example.com", "password", "correct-horse"))))
                .andReturn();
        assertThat(login.getResponse().getStatus()).isEqualTo(401);
        assertThat(body(login).get("detail").asText()).isEqualTo("Email or password is incorrect");

        JsonNode me = me(google);
        assertThat(me.get("id").asText()).isEqualTo(passwordUserId);
        assertThat(refresh(body(google).get("refreshToken").asText()).getResponse().getStatus()).isEqualTo(200);
        assertThat(jdbc.queryForObject("select email_verified from app_user", Boolean.class)).isTrue();
    }

    @Test
    void linkToVerifiedAccountKeepsItsSessions() throws Exception {
        MvcResult first = oidc("GOOGLE", google("g-1", "thandi@example.com", true, "Thandi"), null);
        assertThat(first.getResponse().getStatus()).isEqualTo(201);
        String appleToken = TestIdTokens.apple("a-1", "thandi@example.com", TestIdTokens.NONCE_HASH);
        MvcResult apple = oidc("APPLE", appleToken, null);
        assertThat(apple.getResponse().getStatus()).isEqualTo(200);
        assertThat(me(apple).get("id").asText()).isEqualTo(me(first).get("id").asText());
        assertThat(refresh(body(first).get("refreshToken").asText()).getResponse().getStatus()).isEqualTo(200);
    }

    private MvcResult refresh(String refreshToken) throws Exception {
        return mvc.perform(post("/api/v1/auth/refresh")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("refreshToken", refreshToken))))
                .andReturn();
    }

    @Test
    void unverifiedEmailDoesNotLink() throws Exception {
        String passwordUserId = registerSam();
        MvcResult r = oidc("GOOGLE", google("g-sam", "Sam@example.com", false, "Sam G"), null);
        assertThat(r.getResponse().getStatus()).isEqualTo(201);
        JsonNode me = me(r);
        assertThat(me.get("id").asText()).isNotEqualTo(passwordUserId);
        assertThat(me.get("email").isNull()).isTrue();
    }

    @Test
    void appleWithoutNameUsesRequestThenHiker() throws Exception {
        String withRequestName = TestIdTokens.apple("a-1", null, TestIdTokens.NONCE_HASH);
        MvcResult named = oidc("APPLE", withRequestName, "Thandi");
        assertThat(named.getResponse().getStatus()).isEqualTo(201);
        assertThat(me(named).get("displayName").asText()).isEqualTo("Thandi");

        String noName = TestIdTokens.apple("a-2", null, TestIdTokens.NONCE_HASH);
        MvcResult hiker = oidc("APPLE", noName, null);
        assertThat(hiker.getResponse().getStatus()).isEqualTo(201);
        assertThat(me(hiker).get("displayName").asText()).isEqualTo("Hiker");
    }

    @Test
    void anAppleTokenNeedsTheNonceItWasMadeFor() throws Exception {
        String token = TestIdTokens.apple("a-1", null, TestIdTokens.NONCE_HASH);
        assertThat(oidc("APPLE", token, null, null).getResponse().getStatus()).isEqualTo(401);
        assertThat(oidc("APPLE", token, null, "another").getResponse().getStatus()).isEqualTo(401);
        // The claim itself, which anyone holding the token can read, is not the value behind it.
        assertThat(oidc("APPLE", token, null, TestIdTokens.NONCE_HASH).getResponse().getStatus()).isEqualTo(401);
        String without = TestIdTokens.apple("a-1", null, null);
        assertThat(oidc("APPLE", without, null, TestIdTokens.NONCE).getResponse().getStatus()).isEqualTo(401);
        assertThat(oidc("APPLE", without, null, null).getResponse().getStatus()).isEqualTo(401);
        assertThat(oidc("APPLE", token, null, TestIdTokens.NONCE).getResponse().getStatus()).isEqualTo(201);
    }

    @Test
    void aGoogleTokensNonceIsCheckedOnlyWhenOneIsSent() throws Exception {
        String token = google("g-1", null, false, "Sam");
        assertThat(oidc("GOOGLE", token, null, "any").getResponse().getStatus()).isEqualTo(401);
        assertThat(oidc("GOOGLE", token, null, null).getResponse().getStatus()).isEqualTo(201);
    }

    @Test
    void concurrentFirstSignInResolvesToOneUser() throws Exception {
        int threads = 6;
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        CountDownLatch start = new CountDownLatch(1);
        List<Future<OidcAuthService.SignIn>> results = new ArrayList<>();
        try {
            for (int i = 0; i < threads; i++) {
                String token = google("g-race", "race@example.com", true, "Racer");
                Callable<OidcAuthService.SignIn> call = () -> {
                    start.await();
                    return oidcAuth.signIn(new AuthRequests.Oidc(OidcProvider.GOOGLE, token, null, null));
                };
                results.add(pool.submit(call));
            }
            start.countDown();
            List<OidcAuthService.SignIn> signIns = new ArrayList<>();
            for (Future<OidcAuthService.SignIn> f : results) {
                signIns.add(f.get());
            }
            assertThat(signIns.stream().filter(OidcAuthService.SignIn::created).count()).isEqualTo(1);
        } finally {
            pool.shutdownNow();
        }
        Set<String> userIds = jdbc.queryForList("select user_id::text from identity", String.class)
                .stream().collect(Collectors.toSet());
        assertThat(userIds).hasSize(1);
        assertThat(jdbc.queryForObject("select count(*) from app_user", Integer.class)).isEqualTo(1);
    }

    private String registerSam() throws Exception {
        MvcResult r = mvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of(
                                "email", "sam@example.com", "password", "correct-horse", "displayName", "Sam"))))
                .andReturn();
        assertThat(r.getResponse().getStatus()).isEqualTo(201);
        return me(r).get("id").asText();
    }

    @Test
    void claimingANeverVerifiedAccountDropsItsFriendsRequestsBlocksAndInviteLinks() throws Exception {
        java.util.UUID sam = java.util.UUID.fromString(registerSam());
        java.util.UUID mallory = java.util.UUID.randomUUID();
        jdbc.update("insert into app_user (id, email, email_verified, display_name, created_at) values (?, 'm@example.com', true, 'M', now())",
                mallory);
        jdbc.update("update app_user set searchable = true, display_name = 'Something Rude',"
                + " default_hike_visibility = 'PUBLIC' where id = ?", sam);
        jdbc.update("insert into friendship (user_a, user_b, created_at) values (least(?::uuid, ?::uuid), greatest(?::uuid, ?::uuid), now())",
                sam, mallory, sam, mallory);
        jdbc.update("insert into friend_request (id, from_user, to_user, created_at) values (?, ?, ?, now())",
                java.util.UUID.randomUUID(), mallory, sam);
        jdbc.update("insert into user_block (blocker, blocked, created_at) values (?, ?, now())", sam, mallory);
        jdbc.update("insert into friend_invite (id, user_id, token_hash, expires_at, created_at)"
                + " values (?, ?, ?, now() + interval '7 days', now())", java.util.UUID.randomUUID(), sam, new byte[] {1});
        jdbc.update("insert into hike (id, user_id, visibility, notes_visibility, client_updated_at, revision, received_at, title)"
                + " values (?, ?, 'FRIENDS', 'PRIVATE', now(), 1, now(), 'Planted')", java.util.UUID.randomUUID(), sam);

        assertThat(oidc("GOOGLE", google("g-sam", "sam@example.com", true, "Sam G"), null).getResponse().getStatus())
                .isEqualTo(200);

        for (String sql : List.of(
                "select count(*) from friendship where ? in (user_a, user_b)",
                "select count(*) from friend_request where ? in (from_user, to_user)",
                "select count(*) from user_block where blocker = ?",
                "select count(*) from friend_invite where user_id = ?",
                "select count(*) from hike where user_id = ?")) {
            assertThat(jdbc.queryForObject(sql, Integer.class, sam)).as(sql).isZero();
        }
        assertThat(jdbc.queryForObject("select searchable from app_user where id = ?", Boolean.class, sam)).isFalse();
        // I2: the provider's name and the default sharing replace what the registrant set.
        assertThat(jdbc.queryForObject("select display_name from app_user where id = ?", String.class, sam)).isEqualTo("Sam G");
        assertThat(jdbc.queryForObject("select default_hike_visibility from app_user where id = ?", String.class, sam))
                .isEqualTo("FRIENDS");
    }

    @Test
    void claimingAnAccountWithVisitsWorks() throws Exception {
        java.util.UUID sam = java.util.UUID.fromString(registerSam());
        jdbc.update("insert into landmark (id, region, name, kind, location, updated_at) values ('cape-town/hut', 'cape-town',"
                + " 'Hut', 'hut', ST_SetSRID(ST_MakePoint(18.4, -33.97), 4326)::geography, now())");
        java.util.UUID hike = java.util.UUID.randomUUID();
        jdbc.update("insert into hike (id, user_id, visibility, notes_visibility, client_updated_at, revision, received_at, title)"
                + " values (?, ?, 'FRIENDS', 'PRIVATE', now(), 1, now(), 'Planted')", hike, sam);
        // A visit the hike ticked, and one by hand with a photo.
        jdbc.update("insert into visit (id, user_id, landmark_id, hike_id, client_updated_at, revision, received_at)"
                + " values (?, ?, 'cape-town/hut', ?, now(), 1, now())", java.util.UUID.randomUUID(), sam, hike);
        java.util.UUID byHand = java.util.UUID.randomUUID();
        jdbc.update("insert into visit (id, user_id, landmark_id, visibility, description, client_updated_at, revision, received_at)"
                + " values (?, ?, 'cape-town/hut', 'PUBLIC', 'planted words', now(), 2, now())", byHand, sam);
        jdbc.update("insert into photo (id, user_id, visit_id, width, height, full_bytes, thumb_bytes, client_updated_at,"
                + " revision, received_at) values (?, ?, ?, 1600, 1200, 10, 10, now(), 1, now())",
                java.util.UUID.randomUUID(), sam, byHand);

        assertThat(oidc("GOOGLE", google("g-sam", "sam@example.com", true, "Sam G"), null).getResponse().getStatus())
                .isEqualTo(200);

        for (String sql : List.of(
                "select count(*) from visit where user_id = ?",
                "select count(*) from photo where user_id = ?",
                "select count(*) from hike where user_id = ?")) {
            assertThat(jdbc.queryForObject(sql, Integer.class, sam)).as(sql).isZero();
        }
    }

    @Test
    void providerAccountsCountAsVerified() throws Exception {
        assertThat(me(oidc("GOOGLE", google("g-1", "thandi@example.com", true, "Thandi"), null)).get("verified").asBoolean())
                .isTrue();
        // Even one whose provider gave no proven email: the provider account itself is the proof.
        assertThat(me(oidc("GOOGLE", google("g-2", "x@example.com", false, "X"), null)).get("verified").asBoolean())
                .isTrue();
    }
}
