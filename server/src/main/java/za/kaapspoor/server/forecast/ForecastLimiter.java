package za.kaapspoor.server.forecast;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;

/**
 * At most {@value #PER_MINUTE} calls to MET a minute on behalf of one caller, so one caller cannot use
 * up the whole app's allowance or push everyone's positions out of the cache. Cached answers cost
 * nothing. Counted in memory, like the name search limit (a restart forgets it, which is fine).
 */
@Component
public class ForecastLimiter {

    static final int PER_MINUTE = 20;
    private static final Duration WINDOW = Duration.ofMinutes(1);

    private final Clock clock;
    private final Map<String, Deque<Instant>> recent = new ConcurrentHashMap<>();

    public ForecastLimiter(Clock clock) {
        this.clock = clock;
    }

    /** Zero if the caller may make a call now, else how long until it may. Counts nothing. */
    Duration waitFor(String client) {
        Deque<Instant> times = recent.get(client);
        if (times == null) {
            return Duration.ZERO;
        }
        synchronized (times) {
            return waitFor(times, clock.instant());
        }
    }

    /** As {@link #waitFor}, and counts the call if it may be made. */
    Duration take(String client) {
        Instant now = clock.instant();
        Deque<Instant> times = recent.computeIfAbsent(client, k -> new ArrayDeque<>());
        Duration wait;
        synchronized (times) {
            wait = waitFor(times, now);
            if (wait.isZero()) {
                times.addLast(now);
            }
        }
        if (recent.size() > 10_000) {
            Instant cutoff = now.minus(WINDOW);
            recent.entrySet().removeIf(e -> {
                synchronized (e.getValue()) {
                    return e.getValue().isEmpty() || !e.getValue().peekLast().isAfter(cutoff);
                }
            });
        }
        return wait;
    }

    private static Duration waitFor(Deque<Instant> times, Instant now) {
        Instant cutoff = now.minus(WINDOW);
        while (!times.isEmpty() && !times.peekFirst().isAfter(cutoff)) {
            times.pollFirst();
        }
        return times.size() < PER_MINUTE ? Duration.ZERO : Duration.between(cutoff, times.peekFirst());
    }
}
