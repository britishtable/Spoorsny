package za.kaapspoor.server.premium;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/** At most 10 tester-code tries an hour per account, counted in memory (a restart forgets them, which is fine). */
@Component
public class TesterCodeLimiter {

    static final int PER_HOUR = 10;
    static final String TOO_MANY = "Too many tries. Try again in an hour.";
    private static final Duration WINDOW = Duration.ofHours(1);

    private final Clock clock;
    private final Map<UUID, Deque<Instant>> recent = new ConcurrentHashMap<>();

    public TesterCodeLimiter(Clock clock) {
        this.clock = clock;
    }

    public void check(UUID user) {
        Instant now = clock.instant();
        Instant cutoff = now.minus(WINDOW);
        Deque<Instant> times = recent.computeIfAbsent(user, k -> new ArrayDeque<>());
        synchronized (times) {
            while (!times.isEmpty() && !times.peekFirst().isAfter(cutoff)) {
                times.pollFirst();
            }
            if (times.size() >= PER_HOUR) {
                throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, TOO_MANY);
            }
            times.addLast(now);
        }
        if (recent.size() > 10_000) {
            recent.entrySet().removeIf(e -> {
                synchronized (e.getValue()) {
                    return e.getValue().isEmpty() || !e.getValue().peekLast().isAfter(cutoff);
                }
            });
        }
    }
}
