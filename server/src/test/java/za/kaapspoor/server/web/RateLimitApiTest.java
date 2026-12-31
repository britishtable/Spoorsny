package za.kaapspoor.server.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.fasterxml.jackson.databind.ObjectMapper;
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
import org.springframework.test.web.servlet.MockMvc;
import za.kaapspoor.server.MutableClock;
import za.kaapspoor.server.TestClockConfig;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.mail.RecordingMailerConfig;

/** M1: sign-in, registration, reset, refresh and invite redemption are limited per address and per account. */
@SpringBootTest(properties = "kaapspoor.rate-limits.enabled=true")
@AutoConfigureMockMvc
@Import({TestcontainersConfig.class, TestClockConfig.class, RecordingMailerConfig.class})
@ActiveProfiles("test")
class RateLimitApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MutableClock clock;
    @Autowired RateLimits limits;

    @BeforeEach
    void clean() {
        clock.reset();
        limits.forgetAll();
        TestData.wipe(jdbc);
    }

    private int call(String ip, String path, Map<String, ?> body) throws Exception {
        return mvc.perform(post("/api/v1/auth/" + path).header("Fly-Client-IP", ip)
                        .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body)))
                .andReturn().getResponse().getStatus();
    }

    private int register(String ip, String email) throws Exception {
        return call(ip, "register", Map.of("email", email, "password", "correct-horse", "displayName", "Sam"));
    }

    @Test
    void registrationIsLimitedPerAddressForAnHour() throws Exception {
        for (int i = 0; i < RateLimits.Limit.REGISTER_IP.max(); i++) {
            assertThat(register("203.0.113.1", "u" + i + "@example.com")).isEqualTo(201);
        }
        assertThat(register("203.0.113.1", "one-more@example.com")).isEqualTo(429);
        assertThat(register("203.0.113.2", "elsewhere@example.com")).isEqualTo(201);
        clock.advance(3601);
        assertThat(register("203.0.113.1", "later@example.com")).isEqualTo(201);
    }

    @Test
    void wrongPasswordsLockOneAccountForAWhileFromAnywhere() throws Exception {
        register("203.0.113.9", "sam@example.com");
        for (int i = 0; i < RateLimits.Limit.LOGIN_FAILURES_ACCOUNT.max(); i++) {
            // Spread over many addresses: the per-account limit must still hold.
            assertThat(call("198.51.100." + i, "login", Map.of("email", "sam@example.com", "password", "wrong-guess-" + i)))
                    .isEqualTo(401);
        }
        assertThat(call("198.51.100.200", "login", Map.of("email", "sam@example.com", "password", "correct-horse")))
                .isEqualTo(429);
        clock.advance(15 * 60 + 1);
        assertThat(call("198.51.100.200", "login", Map.of("email", "sam@example.com", "password", "correct-horse")))
                .isEqualTo(200);
    }

    @Test
    void ipv6AddressesInOneSlash64ShareALimit() throws Exception {
        // I3: anyone with an IPv6 /64 has 2^64 addresses; the limit is on the /64.
        for (int i = 0; i < RateLimits.Limit.REGISTER_IP.max(); i++) {
            assertThat(register("2001:db8:1:2::" + Integer.toHexString(i + 1), "u" + i + "@example.com")).isEqualTo(201);
        }
        assertThat(register("2001:0db8:0001:0002:ffff:eeee:dddd:cccc", "one-more@example.com")).isEqualTo(429);
        assertThat(register("2001:db8:1:3::1", "next-door@example.com")).isEqualTo(201);
    }

    @Test
    void wrongPasswordsSentAllAtOnceGetNoMoreGuessesThanTheLimit() throws Exception {
        // I3: the try is counted before the password is checked, so a burst can't all pass the check first.
        register("203.0.113.9", "sam@example.com");
        int tries = 3 * RateLimits.Limit.LOGIN_FAILURES_ACCOUNT.max();
        java.util.concurrent.ExecutorService pool = java.util.concurrent.Executors.newFixedThreadPool(tries);
        java.util.List<java.util.concurrent.Future<Integer>> answers = new java.util.ArrayList<>();
        java.util.concurrent.CountDownLatch go = new java.util.concurrent.CountDownLatch(1);
        for (int i = 0; i < tries; i++) {
            String ip = "198.51.100." + i;
            String guess = "wrong-guess-" + i;
            answers.add(pool.submit(() -> {
                go.await();
                return call(ip, "login", Map.of("email", "sam@example.com", "password", guess));
            }));
        }
        go.countDown();
        int checked = 0;
        for (java.util.concurrent.Future<Integer> a : answers) {
            if (a.get() == 401) checked++;
        }
        pool.shutdown();
        assertThat(checked).isLessThanOrEqualTo(RateLimits.Limit.LOGIN_FAILURES_ACCOUNT.max());
    }

    @Test
    void aLockedAccountIsPointedAtForgotPassword() throws Exception {
        register("203.0.113.9", "sam@example.com");
        for (int i = 0; i < RateLimits.Limit.LOGIN_FAILURES_ACCOUNT.max(); i++) {
            call("198.51.100." + i, "login", Map.of("email", "sam@example.com", "password", "wrong-guess-" + i));
        }
        String answer = mvc.perform(post("/api/v1/auth/login").header("Fly-Client-IP", "198.51.100.250")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("email", "sam@example.com", "password", "correct-horse"))))
                .andReturn().getResponse().getContentAsString();
        assertThat(answer).contains("Forgot password");
    }

    @Test
    void aRightPasswordDoesNotUseUpTheAccountsTries() throws Exception {
        register("203.0.113.9", "sam@example.com");
        for (int i = 0; i < 3 * RateLimits.Limit.LOGIN_FAILURES_ACCOUNT.max(); i++) {
            assertThat(call("198.51.100." + i, "login", Map.of("email", "sam@example.com", "password", "correct-horse")))
                    .isEqualTo(200);
        }
    }

    @Test
    void oneAddressCannotSprayLoginsAcrossAccounts() throws Exception {
        for (int i = 0; i < RateLimits.Limit.LOGIN_IP.max(); i++) {
            assertThat(call("192.0.2.7", "login", Map.of("email", "x" + i + "@example.com", "password", "guess"))).isEqualTo(401);
        }
        assertThat(call("192.0.2.7", "login", Map.of("email", "y@example.com", "password", "guess"))).isEqualTo(429);
    }

    @Test
    void resetRequestsAreLimitedPerAddressAndPerEmail() throws Exception {
        for (int i = 0; i < RateLimits.Limit.RESET_ACCOUNT.max(); i++) {
            assertThat(call("192.0.2." + i, "password-reset", Map.of("email", "victim@example.com"))).isEqualTo(204);
        }
        assertThat(call("192.0.2.100", "password-reset", Map.of("email", "victim@example.com"))).isEqualTo(429);
        for (int i = 0; i < RateLimits.Limit.RESET_IP.max(); i++) {
            call("192.0.2.150", "password-reset", Map.of("email", "p" + i + "@example.com"));
        }
        assertThat(call("192.0.2.150", "password-reset", Map.of("email", "other@example.com"))).isEqualTo(429);
    }

    @Test
    void refreshIsLimitedPerAddress() throws Exception {
        for (int i = 0; i < RateLimits.Limit.REFRESH_IP.max(); i++) {
            assertThat(call("192.0.2.33", "refresh", Map.of("refreshToken", "made-up-" + i))).isEqualTo(401);
        }
        assertThat(call("192.0.2.33", "refresh", Map.of("refreshToken", "made-up"))).isEqualTo(429);
    }

    @Test
    void inviteRedemptionIsLimitedPerAccount() throws Exception {
        register("192.0.2.44", "sam@example.com");
        jdbc.update("update app_user set email_verified = true");
        String access = json.readTree(mvc.perform(post("/api/v1/auth/login").header("Fly-Client-IP", "192.0.2.44")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("email", "sam@example.com", "password", "correct-horse"))))
                .andReturn().getResponse().getContentAsString()).get("accessToken").asText();
        for (int i = 0; i < RateLimits.Limit.REDEEM_ACCOUNT.max(); i++) {
            assertThat(mvc.perform(post("/api/v1/friends/invites/redeem").header("Authorization", "Bearer " + access)
                            .header("Fly-Client-IP", "192.0.2." + (i % 200))
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("token", UUID.randomUUID().toString().replace("-", "")))))
                    .andReturn().getResponse().getStatus()).isEqualTo(404);
        }
        assertThat(mvc.perform(post("/api/v1/friends/invites/redeem").header("Authorization", "Bearer " + access)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"token\":\"abc\"}"))
                .andReturn().getResponse().getStatus()).isEqualTo(429);
    }

    private String login(String ip, String email) throws Exception {
        return json.readTree(mvc.perform(post("/api/v1/auth/login").header("Fly-Client-IP", ip)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("email", email, "password", "correct-horse"))))
                .andReturn().getResponse().getContentAsString()).get("accessToken").asText();
    }

    private org.springframework.test.web.servlet.ResultActions friendRequest(String access, UUID to) throws Exception {
        return mvc.perform(post("/api/v1/friends/requests").header("Authorization", "Bearer " + access)
                .contentType(MediaType.APPLICATION_JSON).content("{\"userId\":\"" + to + "\"}"));
    }

    @Test
    void fortyFirstFriendRequestInADayIs429() throws Exception {
        register("192.0.2.66", "sam@example.com");
        register("192.0.2.67", "thandi@example.com");
        jdbc.update("update app_user set email_verified = true, searchable = true");
        UUID thandi = jdbc.queryForObject("select id from app_user where email = 'thandi@example.com'", UUID.class);
        String access = login("192.0.2.66", "sam@example.com");
        // Asking and cancelling over and over never has more than one request waiting, so the cap of 20
        // waiting does not stop it. The daily limit does.
        for (int i = 0; i < RateLimits.Limit.FRIEND_REQUEST_ACCOUNT.max(); i++) {
            assertThat(friendRequest(access, thandi).andReturn().getResponse().getStatus()).as("request %d", i).isEqualTo(200);
            UUID id = jdbc.queryForObject("select id from friend_request", UUID.class);
            assertThat(mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                            .delete("/api/v1/friends/requests/" + id).header("Authorization", "Bearer " + access))
                    .andReturn().getResponse().getStatus()).isEqualTo(204);
        }
        assertThat(RateLimits.Limit.FRIEND_REQUEST_ACCOUNT.max()).isEqualTo(40);
        friendRequest(access, thandi)
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isTooManyRequests())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.detail")
                        .value("You've sent a lot of friend requests today. Try again tomorrow."));
        assertThat(jdbc.queryForObject("select count(*) from friend_request", Integer.class)).isZero();
        // Someone else's count is their own.
        assertThat(friendRequest(login("192.0.2.67", "thandi@example.com"),
                jdbc.queryForObject("select id from app_user where email = 'sam@example.com'", UUID.class))
                .andReturn().getResponse().getStatus()).isEqualTo(200);
        jdbc.update("delete from friend_request");
        clock.advance(24 * 3600 + 1);
        assertThat(friendRequest(login("192.0.2.66", "sam@example.com"), thandi).andReturn().getResponse().getStatus())
                .isEqualTo(200);
    }

    @Test
    void uploadUrlsAreLimitedPerAccount() throws Exception {
        register("192.0.2.55", "sam@example.com");
        jdbc.update("update app_user set email_verified = true");
        String access = json.readTree(mvc.perform(post("/api/v1/auth/login").header("Fly-Client-IP", "192.0.2.55")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("email", "sam@example.com", "password", "correct-horse"))))
                .andReturn().getResponse().getContentAsString()).get("accessToken").asText();
        for (int i = 0; i <= RateLimits.Limit.UPLOAD_URL_ACCOUNT.max(); i++) {
            // A hike's file and a route's count as one.
            String path = i % 2 == 0 ? "/api/v2/routes/" + UUID.randomUUID() + "/upload" : "/api/v2/hikes/" + UUID.randomUUID() + "/line/upload";
            int status = mvc.perform(post(path)
                            .header("Authorization", "Bearer " + access)
                            .contentType(MediaType.APPLICATION_JSON).content("{\"bytes\":1000,\"fileId\":\"" + UUID.randomUUID() + "\"}"))
                    .andReturn().getResponse().getStatus();
            assertThat(status).as("upload URL %d", i).isEqualTo(i < RateLimits.Limit.UPLOAD_URL_ACCOUNT.max() ? 200 : 429);
        }
    }

    @Test
    void photoUploadUrlsHaveTheirOwnLimitPerAccount() throws Exception {
        register("192.0.2.56", "pat@example.com");
        jdbc.update("update app_user set email_verified = true");
        String access = json.readTree(mvc.perform(post("/api/v1/auth/login").header("Fly-Client-IP", "192.0.2.56")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("email", "pat@example.com", "password", "correct-horse"))))
                .andReturn().getResponse().getContentAsString()).get("accessToken").asText();
        String body = "{\"hikeId\":\"" + UUID.randomUUID() + "\",\"fullBytes\":1000,\"thumbBytes\":100}";
        for (int i = 0; i <= RateLimits.Limit.PHOTO_UPLOAD_URL_ACCOUNT.max(); i++) {
            int status = mvc.perform(post("/api/v1/photos/" + UUID.randomUUID() + "/upload")
                            .header("Authorization", "Bearer " + access)
                            .contentType(MediaType.APPLICATION_JSON).content(body))
                    .andReturn().getResponse().getStatus();
            assertThat(status).as("photo upload URL %d", i)
                    .isEqualTo(i < RateLimits.Limit.PHOTO_UPLOAD_URL_ACCOUNT.max() ? 200 : 429);
        }
    }

    /** They are told to confirm their address, and once they have, their files go up at once. */
    @Test
    void askingBeforeTheAddressIsConfirmedUsesUpNoUploads() throws Exception {
        register("192.0.2.57", "kim@example.com");
        String access = login("192.0.2.57", "kim@example.com");
        String line = "{\"bytes\":1000,\"fileId\":\"" + UUID.randomUUID() + "\"}";
        String photo = "{\"hikeId\":\"" + UUID.randomUUID() + "\",\"fullBytes\":1000,\"thumbBytes\":100}";
        Map<String, String> uploads = Map.of("/api/v2/hikes/%s/line/upload", line, "/api/v2/routes/%s/upload", line,
                "/api/v1/photos/%s/upload", photo);
        for (var u : uploads.entrySet()) {
            for (int i = 0; i <= RateLimits.Limit.PHOTO_UPLOAD_URL_ACCOUNT.max(); i++) {
                assertThat(upload(access, u.getKey(), u.getValue())).as("%s, unconfirmed, %d", u.getKey(), i).isEqualTo(403);
            }
        }
        jdbc.update("update app_user set email_verified = true");
        for (var u : uploads.entrySet()) {
            assertThat(upload(access, u.getKey(), u.getValue())).as(u.getKey()).isEqualTo(200);
        }
    }

    private int upload(String access, String path, String body) throws Exception {
        return mvc.perform(post(path.formatted(UUID.randomUUID())).header("Authorization", "Bearer " + access)
                .contentType(MediaType.APPLICATION_JSON).content(body)).andReturn().getResponse().getStatus();
    }

    /** Sam and Thandi, friends, and a finished hike of Thandi's. Returns Sam's access token and the hike's id. */
    private record Friends(String access, UUID hike) {}

    private Friends friendWithAHike() throws Exception {
        register("192.0.2.80", "sam@example.com");
        register("192.0.2.81", "thandi@example.com");
        jdbc.update("update app_user set email_verified = true");
        UUID sam = jdbc.queryForObject("select id from app_user where email = 'sam@example.com'", UUID.class);
        UUID thandi = jdbc.queryForObject("select id from app_user where email = 'thandi@example.com'", UUID.class);
        za.kaapspoor.server.hike.ShareFixtures share = new za.kaapspoor.server.hike.ShareFixtures(jdbc);
        share.befriend(sam, thandi);
        return new Friends(login("192.0.2.80", "sam@example.com"), share.hike(thandi, "FRIENDS", null));
    }

    @Test
    void reactionsAreLimited() throws Exception {
        Friends f = friendWithAHike();
        for (int i = 0; i <= RateLimits.Limit.REACTION_ACCOUNT.max(); i++) {
            var res = mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                            .put("/api/v1/hikes/" + f.hike() + "/reaction").header("Authorization", "Bearer " + f.access()))
                    .andReturn().getResponse();
            boolean last = i == RateLimits.Limit.REACTION_ACCOUNT.max();
            assertThat(res.getStatus()).as("reaction %d", i).isEqualTo(last ? 429 : 204);
            if (last) assertThat(res.getContentAsString()).contains("That's a lot of reactions. Try again in a while.");
        }
    }

    @Test
    void commentsAreLimited() throws Exception {
        Friends f = friendWithAHike();
        for (int i = 0; i <= RateLimits.Limit.COMMENT_ACCOUNT.max(); i++) {
            var res = mvc.perform(post("/api/v1/hikes/" + f.hike() + "/comments").header("Authorization", "Bearer " + f.access())
                            .contentType(MediaType.APPLICATION_JSON).content("{\"body\":\"Hello " + i + "\"}"))
                    .andReturn().getResponse();
            boolean last = i == RateLimits.Limit.COMMENT_ACCOUNT.max();
            assertThat(res.getStatus()).as("comment %d", i).isEqualTo(last ? 429 : 201);
            if (last) assertThat(res.getContentAsString()).contains("That's a lot of comments. Try again in a while.");
        }
        assertThat(jdbc.queryForObject("select count(*) from comment", Integer.class))
                .isEqualTo(RateLimits.Limit.COMMENT_ACCOUNT.max());
    }

    @Test
    void theHundredAndTwentyFirstProfileInAnHourIs429() throws Exception {
        register("203.0.113.9", "sam@example.com");
        String token = json.readTree(mvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("email", "sam@example.com", "password", "correct-horse"))))
                .andReturn().getResponse().getContentAsString()).get("accessToken").asText();
        java.util.UUID me = jdbc.queryForObject("select id from app_user where email = 'sam@example.com'", java.util.UUID.class);
        int last = 0;
        for (int i = 0; i <= RateLimits.Limit.PROFILE_ACCOUNT.max(); i++) {
            last = mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                            .get("/api/v1/people/" + me + "/profile").header("Authorization", "Bearer " + token))
                    .andReturn().getResponse().getStatus();
            if (i < RateLimits.Limit.PROFILE_ACCOUNT.max()) assertThat(last).isEqualTo(200);
        }
        assertThat(last).isEqualTo(429);
    }
}
