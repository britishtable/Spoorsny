package za.kaapspoor.server.forecast;

import java.io.IOException;
import java.net.http.HttpClient;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayDeque;
import java.util.Deque;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.http.HttpHeaders;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

/**
 * MET Norway Locationforecast 2.0, kept within its terms of service: nothing is asked again before the
 * last answer's {@code Expires}, then only with {@code If-Modified-Since}; a 429 or 503 stops every
 * call for a while, any other failure the calls for that position; and the whole app makes at most {@value #PER_SECOND} calls a second.
 */
@Component
@EnableConfigurationProperties(MetProperties.class)
public class MetClient {

    static final int PER_SECOND = 10;
    private static final Duration MIN_BACK_OFF = Duration.ofSeconds(60);
    private static final Duration MAX_BACK_OFF = Duration.ofDays(1);
    /** Used when an answer carries no usable Expires. */
    private static final Duration MIN_FRESH = Duration.ofSeconds(60);
    private static final Duration SECOND = Duration.ofSeconds(1);

    private static final Logger log = LoggerFactory.getLogger(MetClient.class);

    private final RestClient http;
    private final ForecastCache cache;
    private final ForecastLimiter limiter;
    private final Clock clock;
    private final Deque<Instant> calls = new ArrayDeque<>();
    private volatile Instant backOffUntil = Instant.MIN;

    @Autowired
    MetClient(
            MetProperties properties,
            ForecastCache cache,
            ForecastLimiter limiter,
            Clock clock,
            RestClient.Builder builder) {
        this(builder.requestFactory(withTimeouts()), properties, cache, limiter, clock);
    }

    /** For tests, which bind a mock server to the builder. */
    MetClient(
            RestClient.Builder builder,
            MetProperties properties,
            ForecastCache cache,
            ForecastLimiter limiter,
            Clock clock) {
        this.http = builder
                .baseUrl(properties.baseUrl())
                .defaultHeader(HttpHeaders.USER_AGENT, properties.userAgent())
                .build();
        this.cache = cache;
        this.limiter = limiter;
        this.clock = clock;
    }

    private static JdkClientHttpRequestFactory withTimeouts() {
        var factory = new JdkClientHttpRequestFactory(
                HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build());
        factory.setReadTimeout(Duration.ofSeconds(10));
        return factory;
    }

    /** As {@link #get(MetKey, String)}, for no caller in particular: no per-caller limit. */
    MetAnswer get(MetKey key) throws MetUnavailableException {
        return get(key, null);
    }

    /**
     * The answer for a position: cached while fresh, and the stale one when MET cannot be asked or
     * {@code client} has had its share of calls (null: not limited).
     */
    public MetAnswer get(MetKey key, String client) throws MetUnavailableException {
        ForecastCache.Slot slot = cache.find(key);
        if (slot == null) {
            // A position that cannot be asked for now gets no slot, so it pushes no cached one out.
            Instant now = clock.instant();
            if (now.isBefore(backOffUntil)) {
                throw new MetUnavailableException("MET asked us to wait", Duration.between(now, backOffUntil), null);
            }
            if (client != null && !limiter.waitFor(client).isZero()) {
                throw new ForecastLimitedException(limiter.waitFor(client));
            }
            slot = cache.slot(key);
        }
        synchronized (slot) {
            MetAnswer cached = slot.answer;
            Instant now = clock.instant();
            if (cached != null && now.isBefore(cached.expires())) {
                return cached;
            }
            if (now.isBefore(backOffUntil)) {
                return stale(cached, "MET asked us to wait", Duration.between(now, backOffUntil), null);
            }
            if (now.isBefore(slot.retryAt)) {
                return stale(cached, "MET did not answer", Duration.between(now, slot.retryAt), null);
            }
            // Before the whole-app cap, so a caller over its share uses none of it.
            if (client != null) {
                Duration wait = limiter.take(client);
                if (!wait.isZero()) {
                    if (cached != null) {
                        return cached;
                    }
                    throw new ForecastLimitedException(wait);
                }
            }
            if (!permit(now)) {
                return stale(cached, "Too many calls to MET", SECOND, null);
            }
            try {
                slot.answer = ask(key, cached);
                return slot.answer;
            } catch (Refused e) {
                backOffUntil = clock.instant().plus(e.wait);
                log.warn("MET answered {}: no calls for {}", e.status, e.wait);
                return stale(cached, "MET asked us to wait", e.wait, null);
            } catch (RestClientException e) {
                // Timed from the failure, so those queued on this slot during a slow call do not ask too.
                slot.retryAt = clock.instant().plus(MIN_BACK_OFF);
                log.warn("MET call failed for {}", key, e);
                return stale(cached, "MET did not answer", MIN_BACK_OFF, e);
            }
        }
    }

    private static MetAnswer stale(MetAnswer cached, String why, Duration retryAfter, Throwable cause)
            throws MetUnavailableException {
        if (cached != null) {
            return cached;
        }
        throw new MetUnavailableException(why, retryAfter, cause);
    }

    /** A sliding one-second window over the calls actually made. */
    private boolean permit(Instant now) {
        synchronized (calls) {
            while (!calls.isEmpty() && !calls.peekFirst().isAfter(now.minus(SECOND))) {
                calls.pollFirst();
            }
            if (calls.size() >= PER_SECOND) {
                return false;
            }
            calls.addLast(now);
            return true;
        }
    }

    private MetAnswer ask(MetKey key, MetAnswer cached) {
        return http.get()
                .uri(uri -> {
                    uri.queryParam("lat", key.lat()).queryParam("lon", key.lon());
                    if (key.altM() != MetKey.NO_ALTITUDE) {
                        uri.queryParam("altitude", key.altM());
                    }
                    return uri.build();
                })
                .headers(headers -> {
                    if (cached != null && cached.lastModified() != null) {
                        headers.set(HttpHeaders.IF_MODIFIED_SINCE, cached.lastModified());
                    }
                })
                .exchange((request, response) -> {
                    int status = response.getStatusCode().value();
                    HttpHeaders headers = response.getHeaders();
                    Instant now = clock.instant();
                    if (status == 429 || status == 503) {
                        throw new Refused(status, backOff(headers.getFirst(HttpHeaders.RETRY_AFTER), now));
                    }
                    String lastModified = headers.getFirst(HttpHeaders.LAST_MODIFIED);
                    if (status == 304 && cached != null) {
                        return new MetAnswer(cached.body(), expires(headers, now),
                                lastModified != null ? lastModified : cached.lastModified(), now);
                    }
                    // 203 is MET's warning that the product version is deprecated; the body is still good.
                    if (status != 200 && status != 203) {
                        throw new RestClientException("MET answered " + status);
                    }
                    String body = response.bodyTo(String.class);
                    if (body == null || body.isBlank()) {
                        throw new IOException("MET sent an empty body");
                    }
                    return new MetAnswer(body, expires(headers, now), lastModified, now);
                });
    }

    private static Instant expires(HttpHeaders headers, Instant now) {
        long millis = headers.getExpires();
        Instant expires = millis < 0 ? Instant.MIN : Instant.ofEpochMilli(millis);
        return expires.isAfter(now) ? expires : now.plus(MIN_FRESH);
    }

    /** Retry-After in seconds or as an HTTP date, never less than a minute nor more than a day. */
    private static Duration backOff(String retryAfter, Instant now) {
        Duration wait = MIN_BACK_OFF;
        if (retryAfter != null) {
            try {
                wait = Duration.ofSeconds(Long.parseLong(retryAfter.trim()));
            } catch (NumberFormatException e) {
                try {
                    wait = Duration.between(now,
                            ZonedDateTime.parse(retryAfter, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant());
                } catch (DateTimeParseException ignored) {
                    // Unreadable: the minimum stands.
                }
            }
        }
        if (wait.compareTo(MAX_BACK_OFF) > 0) {
            return MAX_BACK_OFF;
        }
        return wait.compareTo(MIN_BACK_OFF) < 0 ? MIN_BACK_OFF : wait;
    }

    /** A 429 or 503, carried out of the response handler. */
    private static final class Refused extends RuntimeException {
        final int status;
        final Duration wait;

        Refused(int status, Duration wait) {
            this.status = status;
            this.wait = wait;
        }
    }
}
