package za.kaapspoor.server.web;

import jakarta.servlet.http.HttpServletRequest;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.ArrayDeque;
import java.util.Collections;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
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
 * falls back to the socket address. An IPv6 address counts by its /64, since anyone with one has 2^64 of them.
 * At most {@link #MAX_KEYS} counters are kept; past that the least recently used one is forgotten, so an
 * endless supply of addresses or emails can't fill the memory. {@code kaapspoor.rate-limits.enabled=false} turns every limit off (the
 * test profile does, since its tests register many accounts from one address).
 */
@Component
public class RateLimits {

    public enum Limit {
        LOGIN_IP(30, Duration.ofMinutes(10)),
        /** Sign-in tries that were not right, from any address: an account cannot be guessed at faster than this. */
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
        UPLOAD_URL_ACCOUNT(30, Duration.ofHours(1)),
        /** Signed photo upload URLs: each lets at most 3.3 MB in. Enough for a premium hike's 100 in an hour. */
        PHOTO_UPLOAD_URL_ACCOUNT(120, Duration.ofHours(1)),
        /** Map pictures of hikes sent: each is at most 1 MB, and takes the place of the hike's last. */
        MAP_PICTURE_ACCOUNT(120, Duration.ofHours(1)),
        /** Signed links to upload a profile picture: each lets at most 300 KB in. */
        AVATAR_UPLOAD_ACCOUNT(10, Duration.ofHours(1)),
        /** Profiles opened: far more than a person reads, too few to walk through everyone. */
        PROFILE_ACCOUNT(120, Duration.ofHours(1)),
        /** Friend requests sent, answered or not: asking and cancelling got round the cap of 20 waiting. */
        FRIEND_REQUEST_ACCOUNT(40, Duration.ofHours(24)),
        /** "Well done" said, whether or not it was taken back. */
        REACTION_ACCOUNT(120, Duration.ofHours(1)),
        /** Comments posted, so that nobody can bury a hike. */
        COMMENT_ACCOUNT(30, Duration.ofHours(1)),
        /** "Is this account premium?" asked: the app asks at most once a minute, on each of a person's devices. */
        PREMIUM_READ_ACCOUNT(120, Duration.ofMinutes(10)),
        /** Each one asks RevenueCat, after a purchase or a restore. */
        PREMIUM_REFRESH_ACCOUNT(20, Duration.ofMinutes(10)),
        /** The premium record, for "Export my data". */
        PREMIUM_RECORD_ACCOUNT(20, Duration.ofHours(1)),
        /** Tester codes tried, right or wrong: they are short enough to guess at. */
        TESTER_CODE_ACCOUNT(10, Duration.ofHours(1)),
        /** Everything an admin does to accounts' premium: a stolen admin sign-in can't try a list of addresses. */
        PREMIUM_ADMIN_ACCOUNT(120, Duration.ofHours(1));

        private final int max;
        private final Duration window;

        Limit(int max, Duration window) {
            this.max = max;
            this.window = window;
        }

        public int max() { return max; }
    }

    static final String TOO_MANY = "Too many tries. Wait a little and try again.";
    public static final String ACCOUNT_LOCKED = "Too many wrong passwords for this account. Wait 15 minutes,"
            + " or use \"Forgot password\" to set a new one.";
    static final int MAX_KEYS = 100_000;
    private static final Pattern IPV6 = Pattern.compile("[0-9A-Fa-f:.]+");

    private final Clock clock;
    private final boolean enabled;
    private final Map<String, Deque<Instant>> recent;

    @Autowired
    public RateLimits(Clock clock, @Value("${kaapspoor.rate-limits.enabled:true}") boolean enabled) {
        this(clock, enabled, MAX_KEYS);
    }

    RateLimits(Clock clock, boolean enabled, int maxKeys) {
        this.clock = clock;
        this.enabled = enabled;
        this.recent = Collections.synchronizedMap(new LinkedHashMap<>(1024, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String, Deque<Instant>> eldest) {
                return size() > maxKeys;
            }
        });
    }

    /** Counts one try, or answers 429 with {@code message} if the limit is already reached. */
    public void hit(Limit limit, String key, String message) {
        take(limit, key, true, message);
    }

    /** Takes back the most recent try counted by {@link #hit} (a sign-in that turned out right). */
    public void refund(Limit limit, String key) {
        if (!enabled || key == null) return;
        Deque<Instant> times = recent.get(limit.name() + ':' + key);
        if (times == null) return;
        synchronized (times) {
            times.pollLast();
        }
    }

    int size() {
        return recent.size();
    }

    /** Counts one try, or answers 429 if the limit is already reached. */
    public void hit(Limit limit, String key) {
        take(limit, key, true, TOO_MANY);
    }

    /** Answers 429 if the limit is reached, without counting anything. */
    public void check(Limit limit, String key) {
        take(limit, key, false, TOO_MANY);
    }

    private void take(Limit limit, String key, boolean count, String message) {
        if (!enabled || key == null) return;
        Instant now = clock.instant();
        Instant cutoff = now.minus(limit.window);
        Deque<Instant> times = recent.computeIfAbsent(limit.name() + ':' + key, k -> new ArrayDeque<>());
        synchronized (times) {
            while (!times.isEmpty() && !times.peekFirst().isAfter(cutoff)) {
                times.pollFirst();
            }
            if (times.size() >= limit.max) {
                throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, message);
            }
            if (count) times.addLast(now);
        }
    }

    /** For tests: start every count from nothing. */
    public void forgetAll() {
        recent.clear();
    }

    /** The client's address: Fly's header when present, else the socket's. An IPv6 address becomes its /64. */
    public static String clientIp(HttpServletRequest request) {
        String fly = request.getHeader("Fly-Client-IP");
        String ip = fly != null && !fly.isBlank() ? fly.trim() : request.getRemoteAddr();
        return ip == null ? null : slash64(ip);
    }

    private static String slash64(String ip) {
        String bare = ip.replaceFirst("%.*$", "");
        if (bare.indexOf(':') < 0 || !IPV6.matcher(bare).matches()) return ip;
        try {
            // Bracketed, so it is read as a literal and never looked up.
            byte[] b = InetAddress.getByName("[" + bare + "]").getAddress();
            if (b.length != 16) return ip;
            StringBuilder s = new StringBuilder("v6:");
            for (int i = 0; i < 8; i++) s.append(String.format("%02x", b[i]));
            return s.append("/64").toString();
        } catch (UnknownHostException notAnAddress) {
            return ip;
        }
    }

    /** An email as an account key: trimmed and lower-cased, as accounts store it. */
    public static String emailKey(String email) {
        return email == null ? null : email.trim().toLowerCase(Locale.ROOT);
    }
}
