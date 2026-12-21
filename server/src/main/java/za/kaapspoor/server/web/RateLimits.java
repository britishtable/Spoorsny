package za.kaapspoor.server.web;

import jakarta.servlet.http.HttpServletRequest;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/**
 * Sliding-window limits on the doors an attacker would lean on: sign-in, registration, password reset,
 * refresh, emailed-link confirmation and invite redemption, each per client address and, where there is
 * one, per account. Counted in memory, like {@code SearchLimiter}: right for the one Fly machine this runs
 * on, and a restart forgets the counts. A second machine would need a shared store (Postgres or Redis).
 *
 * <p>The client address is Fly's {@code Fly-Client-IP}, which Fly's proxy sets on every request; off Fly it
 * falls back to the socket address. {@code kaapspoor.rate-limits.enabled=false} turns every limit off (the
 * test profile does, since its tests register many accounts from one address).
 */
@Component
public class RateLimits {

    public enum Limit {
        LOGIN_IP(30, Duration.ofMinutes(10)),
        /** Failed sign-ins only, from any address: an account cannot be guessed at faster than this. */
        LOGIN_FAILURES_ACCOUNT(10, Duration.ofMinutes(15)),
        REGISTER_IP(10, Duration.ofHours(1)),
        OIDC_IP(30, Duration.ofMinutes(10)),
        REFRESH_IP(120, Duration.ofMinutes(10)),
        RESET_IP(10, Duration.ofHours(1)),
        RESET_ACCOUNT(5, Duration.ofHours(1)),
        /** Opening an emailed link: a password reset or an email verification. */
        CONFIRM_IP(30, Duration.ofHours(1)),
        RESEND_VERIFICATION_IP(10, Duration.ofHours(1)),
        REDEEM_IP(60, Duration.ofHours(1)),
        REDEEM_ACCOUNT(20, Duration.ofHours(1)),
        /** Signed upload URLs: each lets up to 5 MB into storage, recorded or not. */
        UPLOAD_URL_ACCOUNT(30, Duration.ofHours(1));

        private final int max;
        private final Duration window;

        Limit(int max, Duration window) {
            this.max = max;
            this.window = window;
        }

        public int max() { return max; }
    }

    static final String TOO_MANY = "Too many tries. Wait a little and try again.";
    private static final int PRUNE_ABOVE = 50_000;

    private final Clock clock;
    private final boolean enabled;
    private final Map<String, Deque<Instant>> recent = new ConcurrentHashMap<>();

    public RateLimits(Clock clock, @Value("${kaapspoor.rate-limits.enabled:true}") boolean enabled) {
        this.clock = clock;
        this.enabled = enabled;
    }

    /** Counts one try, or answers 429 if the limit is already reached. */
    public void hit(Limit limit, String key) {
        take(limit, key, true);
    }

    /** Answers 429 if the limit is reached, without counting anything. */
    public void check(Limit limit, String key) {
        take(limit, key, false);
    }

    /** Counts one try that has already happened (a failed sign-in), never refusing. */
    public void record(Limit limit, String key) {
        if (!enabled || key == null) return;
        Deque<Instant> times = recent.computeIfAbsent(limit.name() + ':' + key, k -> new ArrayDeque<>());
        synchronized (times) {
            times.addLast(clock.instant());
        }
    }

    private void take(Limit limit, String key, boolean count) {
        if (!enabled || key == null) return;
        Instant now = clock.instant();
        Instant cutoff = now.minus(limit.window);
        Deque<Instant> times = recent.computeIfAbsent(limit.name() + ':' + key, k -> new ArrayDeque<>());
        synchronized (times) {
            while (!times.isEmpty() && !times.peekFirst().isAfter(cutoff)) {
                times.pollFirst();
            }
            if (times.size() >= limit.max) {
                throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, TOO_MANY);
            }
            if (count) times.addLast(now);
        }
        if (recent.size() > PRUNE_ABOVE) prune(now);
    }

    /** Drops keys with nothing in the last day, the longest window. */
    private void prune(Instant now) {
        Instant cutoff = now.minus(Duration.ofDays(1));
        recent.entrySet().removeIf(e -> {
            synchronized (e.getValue()) {
                return e.getValue().isEmpty() || !e.getValue().peekLast().isAfter(cutoff);
            }
        });
    }

    /** For tests: start every count from nothing. */
    public void forgetAll() {
        recent.clear();
    }

    /** The client's address: Fly's header when present, else the socket's. */
    public static String clientIp(HttpServletRequest request) {
        String fly = request.getHeader("Fly-Client-IP");
        return fly != null && !fly.isBlank() ? fly.trim() : request.getRemoteAddr();
    }

    /** An email as an account key: trimmed and lower-cased, as accounts store it. */
    public static String emailKey(String email) {
        return email == null ? null : email.trim().toLowerCase(Locale.ROOT);
    }
}
