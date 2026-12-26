package za.kaapspoor.server.premium.revenuecat;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import za.kaapspoor.server.premium.CashierUnavailableException;

/** RevenueCat as the tests need it to be. */
public class FakeRevenueCat implements RevenueCat {

    @TestConfiguration
    public static class Config {
        @Bean
        @Primary
        public FakeRevenueCat fakeRevenueCat() {
            return new FakeRevenueCat();
        }
    }

    public final Map<UUID, Map<String, Subscription>> held = new ConcurrentHashMap<>();
    /** What was asked, in order: "read <id>", "cancel <id> <transaction>", "forget <id>". */
    public final List<String> asked = new ArrayList<>();
    public volatile boolean failing;
    /** Only cancelling, or only deleting, does not work. */
    public volatile boolean cannotCancel;
    public volatile boolean cannotForget;
    /** The server is stopped while it waits for the answer: nothing after the question runs, and nothing catches it. */
    public volatile boolean stopped;

    public void reset() {
        held.clear();
        asked.clear();
        failing = false;
        cannotCancel = false;
        cannotForget = false;
        stopped = false;
    }

    /** The account has a yearly subscription, paid and renewing, to that date. */
    public void holds(UUID user, String transaction, Instant until) {
        held.put(user, Map.of("premium", new Subscription(until, null, null, null, null, null,
                until.minusSeconds(86_400L * 365), "normal", "yearly", "play_store", transaction, false)));
    }

    /** The account is in its free week, which ends then. */
    public void trial(UUID user, String transaction, Instant until, boolean sandbox) {
        held.put(user, Map.of("premium", new Subscription(until, null, null, null, null, null,
                until.minusSeconds(86_400L * 7), "trial", "yearly", "play_store", transaction, sandbox)));
    }

    private void ask(String what) {
        asked.add(what);
        if (stopped) {
            throw new Error("the server was stopped");
        }
        if (failing || cannotCancel && what.startsWith("cancel") || cannotForget && what.startsWith("forget")) {
            throw new CashierUnavailableException("RevenueCat answered 500");
        }
    }

    @Override
    public Map<String, Subscription> subscriptions(UUID userId) {
        ask("read " + userId);
        return held.getOrDefault(userId, Map.of());
    }

    @Override
    public void cancel(UUID userId, String transaction) {
        ask("cancel " + userId + " " + transaction);
    }

    @Override
    public void forget(UUID userId) {
        ask("forget " + userId);
    }
}
