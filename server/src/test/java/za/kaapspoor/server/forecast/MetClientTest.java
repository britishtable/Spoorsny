package za.kaapspoor.server.forecast;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.ExpectedCount.once;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.headerDoesNotExist;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;

import java.time.Duration;
import java.time.Instant;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.client.response.DefaultResponseCreator;
import org.springframework.web.client.RestClient;
import za.kaapspoor.server.MutableClock;

/** The MET client against a mock server: never the real API. */
class MetClientTest {

    private static final String BASE = "https://api.met.no/weatherapi/locationforecast/2.0/complete";
    private static final String URL = BASE + "?lat=-33.99&lon=18.43&altitude=1050";
    private static final String USER_AGENT = "Spoorsny/1.0 https://spoorsny.app";
    private static final String LAST_MODIFIED = "Tue, 22 Dec 2026 08:00:00 GMT";
    private static final MetKey KEY = MetKey.of(-33.98563, 18.43013, 1062);

    private final MutableClock clock = new MutableClock();
    private MockRestServiceServer server;
    private MetClient client;

    @BeforeEach
    void setUp() {
        clock.reset();
        clock.set(Instant.parse("2026-12-22T08:00:00Z"));
        RestClient.Builder builder = RestClient.builder();
        server = MockRestServiceServer.bindTo(builder).build();
        client = new MetClient(
                builder, new MetProperties(USER_AGENT, BASE), new ForecastCache(), new ForecastLimiter(clock), clock);
    }

    private DefaultResponseCreator answer(HttpStatus status, Duration expiresIn) {
        HttpHeaders headers = new HttpHeaders();
        headers.setExpires(clock.instant().plus(expiresIn));
        headers.set(HttpHeaders.LAST_MODIFIED, LAST_MODIFIED);
        return withStatus(status).headers(headers);
    }

    private DefaultResponseCreator ok(String body) {
        return answer(HttpStatus.OK, Duration.ofMinutes(30)).contentType(MediaType.APPLICATION_JSON).body(body);
    }

    private static DefaultResponseCreator refusal(HttpStatus status, String retryAfter) {
        DefaultResponseCreator response = withStatus(status);
        return retryAfter == null ? response : response.header(HttpHeaders.RETRY_AFTER, retryAfter);
    }

    private void expect(DefaultResponseCreator response) {
        server.expect(once(), requestTo(URL)).andRespond(response);
    }

    @Test
    void sendsOurUserAgentAndTheRoundedPosition() throws Exception {
        server.expect(once(), requestTo(URL))
                .andExpect(method(HttpMethod.GET))
                .andExpect(header(HttpHeaders.USER_AGENT, USER_AGENT))
                .andExpect(headerDoesNotExist(HttpHeaders.IF_MODIFIED_SINCE))
                .andRespond(ok("{\"a\":1}"));

        MetAnswer answer = client.get(KEY);

        assertThat(answer.body()).isEqualTo("{\"a\":1}");
        assertThat(answer.expires()).isEqualTo(clock.instant().plus(Duration.ofMinutes(30)));
        assertThat(answer.lastModified()).isEqualTo(LAST_MODIFIED);
        assertThat(answer.fetchedAt()).isEqualTo(clock.instant());
        server.verify();
    }

    @Test
    void nearbyPositionsShareAKey() {
        assertThat(MetKey.of(-33.98563, 18.43013, 1062)).isEqualTo(MetKey.of(-33.9849, 18.4342, 1040));
        assertThat(KEY).isEqualTo(new MetKey(-33.99, 18.43, 1050));
    }

    @Test
    void asksNothingBeforeExpires() throws Exception {
        expect(ok("first"));
        client.get(KEY);
        clock.advance(29 * 60);

        assertThat(client.get(MetKey.of(-33.9849, 18.4342, 1040)).body()).isEqualTo("first");
        server.verify();
    }

    @Test
    void after_expires_sendsIfModifiedSinceAndA304KeepsTheBody() throws Exception {
        expect(ok("first"));
        client.get(KEY);
        clock.advance(31 * 60);
        server.reset();
        server.expect(once(), requestTo(URL))
                .andExpect(header(HttpHeaders.IF_MODIFIED_SINCE, LAST_MODIFIED))
                .andRespond(answer(HttpStatus.NOT_MODIFIED, Duration.ofMinutes(20)));

        MetAnswer revalidated = client.get(KEY);

        assertThat(revalidated.body()).isEqualTo("first");
        assertThat(revalidated.expires()).isEqualTo(clock.instant().plus(Duration.ofMinutes(20)));
        assertThat(revalidated.fetchedAt()).isEqualTo(clock.instant());
        clock.advance(19 * 60);
        assertThat(client.get(KEY)).isEqualTo(revalidated);
        server.verify();
    }

    @Test
    void a429BacksOffForRetryAfterAndServesTheStaleAnswer() throws Exception {
        expect(ok("first"));
        MetAnswer first = client.get(KEY);
        clock.advance(31 * 60);
        server.reset();
        expect(refusal(HttpStatus.TOO_MANY_REQUESTS, "120"));

        assertThat(client.get(KEY)).isEqualTo(first);
        clock.advance(119);
        assertThat(client.get(KEY)).isEqualTo(first);
        server.verify();

        clock.advance(1);
        server.reset();
        expect(ok("second"));
        assertThat(client.get(KEY).body()).isEqualTo("second");
        server.verify();
    }

    @Test
    void a429WithNothingCachedIsUnavailableAndStopsEveryCall() {
        expect(refusal(HttpStatus.TOO_MANY_REQUESTS, "120"));

        assertThatThrownBy(() -> client.get(KEY)).isInstanceOf(MetUnavailableException.class);
        clock.advance(20);
        assertThatThrownBy(() -> client.get(MetKey.of(-34.2, 18.4, 100)))
                .isInstanceOfSatisfying(MetUnavailableException.class,
                        e -> assertThat(e.retryAfter()).isEqualTo(Duration.ofSeconds(100)));
        server.verify();
    }

    @Test
    void a503BacksOffAtLeastAMinute() {
        expect(refusal(HttpStatus.SERVICE_UNAVAILABLE, "5"));

        assertThatThrownBy(() -> client.get(KEY))
                .isInstanceOfSatisfying(MetUnavailableException.class,
                        e -> assertThat(e.retryAfter()).isEqualTo(Duration.ofSeconds(60)));
        clock.advance(59);
        assertThatThrownBy(() -> client.get(KEY)).isInstanceOf(MetUnavailableException.class);
        server.verify();
    }

    @Test
    void anAbsurdRetryAfterIsHeldToADay() {
        expect(refusal(HttpStatus.TOO_MANY_REQUESTS, String.valueOf(Long.MAX_VALUE)));

        assertThatThrownBy(() -> client.get(KEY))
                .isInstanceOfSatisfying(MetUnavailableException.class,
                        e -> assertThat(e.retryAfter()).isEqualTo(Duration.ofDays(1)));
        server.verify();
    }

    @Test
    void anotherFailureServesTheStaleAnswerOrIsUnavailable() throws Exception {
        expect(ok("first"));
        client.get(KEY);
        clock.advance(31 * 60);
        server.reset();
        expect(refusal(HttpStatus.INTERNAL_SERVER_ERROR, null));
        server.expect(once(), requestTo(BASE + "?lat=-34.2&lon=18.4&altitude=100"))
                .andRespond(refusal(HttpStatus.FORBIDDEN, null));

        assertThat(client.get(KEY).body()).isEqualTo("first");
        assertThatThrownBy(() -> client.get(MetKey.of(-34.2, 18.4, 100)))
                .isInstanceOf(MetUnavailableException.class);
        server.verify();
    }

    @Test
    void afterA500ThePositionIsNotAskedAgainForAMinute() throws Exception {
        expect(refusal(HttpStatus.INTERNAL_SERVER_ERROR, null));

        assertThatThrownBy(() -> client.get(KEY)).isInstanceOf(MetUnavailableException.class);
        clock.advance(20);
        assertThatThrownBy(() -> client.get(KEY))
                .isInstanceOfSatisfying(MetUnavailableException.class,
                        e -> assertThat(e.retryAfter()).isEqualTo(Duration.ofSeconds(40)));
        server.verify();

        clock.advance(40);
        server.reset();
        expect(ok("back"));
        assertThat(client.get(KEY).body()).isEqualTo("back");
        server.verify();
    }

    @Test
    void afterAFailedRevalidationTheStaleAnswerIsServedWithoutAsking() throws Exception {
        expect(ok("first"));
        MetAnswer first = client.get(KEY);
        clock.advance(31 * 60);
        server.reset();
        expect(refusal(HttpStatus.FORBIDDEN, null));

        assertThat(client.get(KEY)).isEqualTo(first);
        clock.advance(59);
        assertThat(client.get(KEY)).isEqualTo(first);
        server.verify();
    }

    @Test
    void withoutAnAltitudeNoneIsSent() throws Exception {
        server.expect(once(), requestTo(BASE + "?lat=-33.99&lon=18.43")).andRespond(ok("flat"));

        assertThat(client.get(MetKey.of(-33.98563, 18.43013, null)).body()).isEqualTo("flat");
        server.verify();
    }

    @Test
    void makesAtMostTenCallsInASecond() throws Exception {
        for (int i = 0; i < 10; i++) {
            server.expect(once(), requestTo(BASE + "?lat=-33.99&lon=18.43&altitude=" + i * 50)).andRespond(ok("x"));
        }
        for (int i = 0; i < 10; i++) {
            client.get(MetKey.of(-33.99, 18.43, i * 50));
        }
        assertThatThrownBy(() -> client.get(KEY)).isInstanceOf(MetUnavailableException.class);
        server.verify();

        clock.advance(1);
        server.reset();
        expect(ok("later"));
        assertThat(client.get(KEY).body()).isEqualTo("later");
    }

    /** A position of its own for each number, a kilometre or so apart. */
    private static MetKey position(int i) {
        return MetKey.of(-30.0 - i / 100.0, 20.0, null);
    }

    private void expectAny(int times, Duration expiresIn) {
        for (int i = 0; i < times; i++) {
            server.expect(once(), method(HttpMethod.GET)).andRespond(
                    answer(HttpStatus.OK, expiresIn).contentType(MediaType.APPLICATION_JSON).body("{}"));
        }
    }

    /** One call a second, so the whole-app cap never comes into it. */
    private void useUpTheAllowance(String client) throws Exception {
        for (int i = 0; i < ForecastLimiter.PER_MINUTE; i++) {
            this.client.get(position(i), client);
            clock.advance(1);
        }
    }

    @Test
    void aClientOverItsLimitIsRefusedWhileAnotherStillReachesMet() throws Exception {
        expectAny(ForecastLimiter.PER_MINUTE + 1, Duration.ofMinutes(30));
        useUpTheAllowance("a");

        assertThatThrownBy(() -> client.get(position(100), "a"))
                .isInstanceOfSatisfying(ForecastLimitedException.class, e -> assertThat(e.retryAfter())
                        .isEqualTo(Duration.ofMinutes(1).minusSeconds(ForecastLimiter.PER_MINUTE)));
        assertThat(client.get(position(100), "b").body()).isEqualTo("{}");
        server.verify();
    }

    @Test
    void cachedAnswersCostNothingAndAClientOverItsLimitGetsTheStaleOne() throws Exception {
        expectAny(ForecastLimiter.PER_MINUTE, Duration.ofSeconds(30));
        useUpTheAllowance("a");

        // Fresh: served however often it is asked for.
        MetAnswer first = client.get(position(ForecastLimiter.PER_MINUTE - 1), "a");
        clock.advance(31);
        // Position 5 has expired (30 s) and the client is still over: the old answer, and no call.
        assertThat(client.get(position(5), "a").body()).isEqualTo("{}");
        assertThat(first.body()).isEqualTo("{}");
        server.verify();
    }

    @Test
    void theAllowanceComesBackAfterAMinute() throws Exception {
        expectAny(ForecastLimiter.PER_MINUTE + 1, Duration.ofMinutes(30));
        useUpTheAllowance("a");

        clock.advance(60);

        assertThat(client.get(position(100), "a").body()).isEqualTo("{}");
        server.verify();
    }

    @Test
    void refusedPositionsDoNotPushCachedOnesOut() throws Exception {
        expectAny(ForecastLimiter.PER_MINUTE, Duration.ofMinutes(30));
        useUpTheAllowance("a");

        for (int i = 0; i < ForecastCache.MAX_ENTRIES + 1; i++) {
            MetKey unseen = position(1000 + i);
            assertThatThrownBy(() -> client.get(unseen, "a")).isInstanceOf(ForecastLimitedException.class);
        }

        assertThat(client.get(position(0), "b").body()).isEqualTo("{}");
        server.verify();
    }
}
