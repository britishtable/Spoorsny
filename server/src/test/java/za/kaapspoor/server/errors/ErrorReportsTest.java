package za.kaapspoor.server.errors;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.sentry.Breadcrumb;
import io.sentry.Hint;
import io.sentry.ITransportFactory;
import io.sentry.Sentry;
import io.sentry.SentryEnvelope;
import io.sentry.protocol.Request;
import io.sentry.protocol.User;
import io.sentry.transport.ITransport;
import io.sentry.transport.RateLimiter;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import za.kaapspoor.server.MutableClock;

/** Reads what would go over the wire: the whole envelope, after the real SDK has built it. */
class ErrorReportsTest {

    // Not a real key or project.
    private static final String DSN = "https://0000000000000000@o0.ingest.de.sentry.io/0";
    private static final Logger log = LoggerFactory.getLogger("za.kaapspoor.server.SomeService");

    private final List<String> wire = new CopyOnWriteArrayList<>();
    private final MutableClock clock = new MutableClock();
    private final ErrorReports reports = new ErrorReports("", clock);

    @AfterEach
    void stop() {
        reports.stop();
    }

    private void start() {
        ITransportFactory captured = (o, details) -> new ITransport() {
            @Override
            public void send(SentryEnvelope envelope, Hint hint) throws IOException {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                try {
                    o.getSerializer().serialize(envelope, out);
                } catch (Exception e) {
                    throw new IOException(e);
                }
                wire.add(out.toString(StandardCharsets.UTF_8));
            }

            @Override public void flush(long timeoutMillis) {}
            @Override public RateLimiter getRateLimiter() { return null; }
            @Override public void close(boolean isRestarting) {}
            @Override public void close() {}
        };
        reports.start(options -> {
            ErrorReports.configure(options, DSN);
            options.setTransportFactory(captured);
        });
    }

    private static JsonNode event(String envelope) throws Exception {
        for (String line : envelope.split("\n")) {
            JsonNode n = new ObjectMapper().readTree(line);
            if (n.has("exception")) {
                return n;
            }
        }
        throw new AssertionError("no event in " + envelope);
    }

    @Test
    void anUnhandledExceptionIsReportedWithWhereItHappenedAndNothingPersonal() throws Exception {
        start();
        // Everything a report could pick up, put where the SDK would find it.
        Sentry.configureScope(scope -> {
            User user = new User();
            user.setId("11111111-2222-4333-8444-555555555555");
            user.setEmail("scope@example.com");
            user.setIpAddress("196.25.1.9");
            scope.setUser(user);
            Request request = new Request();
            request.setUrl("https://api.spoorsny.app/api/v1/hikes");
            request.setHeaders(Map.of("Authorization", "Bearer headersecret"));
            request.setCookies("cookiesecret");
            request.setData("bodysecret");
            scope.setRequest(request);
            scope.setExtra("notes", "extrasecret");
            scope.setTag("walker", "tagsecret");
            scope.setTransaction("/f/invitesecret");
            scope.setContexts("walk", Map.of("lat", -33.96));
            scope.addBreadcrumb(new Breadcrumb("crumbsecret"));
        });

        log.error("Unhandled exception for {}", "sam@example.com", new IllegalStateException(
                "hike of sam@example.com at -33.9628, 18.4098 from 196.25.1.9",
                new IllegalArgumentException("Text 'a private note' could not be parsed")));

        assertThat(wire).hasSize(1);
        // Without the time the report was made, which is no secret: at 33.96 seconds past the minute it looks like the latitude.
        String sent = wire.get(0).replaceAll("\"timestamp\":\"\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z\"", "\"timestamp\":\"\"");
        assertThat(sent).contains("\"timestamp\":\"\"").doesNotContain("secret", "example.com", "33.96", "18.40", "196.25", "private note",
                "11111111-2222", "\"user\"", "\"request\"", "breadcrumb", "server_name");
        JsonNode e = event(wire.get(0));
        assertThat(e.get("logger").asText()).isEqualTo("za.kaapspoor.server.SomeService");
        assertThat(e.get("message").get("formatted").asText()).isEqualTo("Unhandled exception for [email]");
        JsonNode values = e.get("exception").get("values");
        assertThat(values.findValuesAsText("type"))
                .contains("IllegalStateException", "IllegalArgumentException");
        assertThat(values.toString()).contains("hike of [email] at [position] from [ip]")
                .contains("anUnhandledExceptionIsReportedWithWhereItHappenedAndNothingPersonal");
    }

    @Test
    void warningsAndHibernatesOwnEchoOfARefusedWriteAreNotReported() {
        start();
        log.warn("MET call failed", new IllegalStateException("x"));
        LoggerFactory.getLogger("org.hibernate.engine.jdbc.spi.SqlExceptionHelper").error("duplicate key");
        assertThat(wire).isEmpty();
    }

    @Test
    void anOutageDoesNotSpendTheMonthsAllowance() {
        start();
        for (int i = 0; i < 100; i++) {
            log.error("Unhandled exception", new IllegalStateException("database is down"));
        }
        assertThat(wire).hasSize(ErrorReports.MAX_AN_HOUR);
        clock.advance(3601);
        log.error("Unhandled exception", new IllegalStateException("still down"));
        assertThat(wire).hasSize(ErrorReports.MAX_AN_HOUR + 1);
    }

    @Test
    void withoutADsnOrWithOneOutsideTheEuNothingStarts() {
        for (String dsn : new String[] {"", "  ", "nonsense", "https://0000@o0.ingest.us.sentry.io/0",
            "https://0000@evil.example/.ingest.de.sentry.io"}) {
            ErrorReports off = new ErrorReports(dsn, Clock.systemUTC());
            off.start();
            log.error("nobody hears this");
            assertThat(Sentry.isEnabled()).isFalse();
            off.stop();
        }
        assertThat(ErrorReports.inTheEu(DSN)).isTrue();
    }
}
