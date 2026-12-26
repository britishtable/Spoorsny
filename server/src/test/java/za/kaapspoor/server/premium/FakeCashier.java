package za.kaapspoor.server.premium;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;

/** A till the tests fill in by hand. The real one for Google Play is a bean only when its key is set. */
class FakeCashier implements Cashier {

    /** One fake for each source. */
    @TestConfiguration
    static class Config {
        @Bean
        FakeCashier playCashier() {
            return new FakeCashier(Source.PLAY);
        }

        @Bean
        FakeCashier webCashier() {
            return new FakeCashier(Source.WEB);
        }
    }

    private final Source source;
    final Map<UUID, List<SubscriptionSnapshot>> held = new ConcurrentHashMap<>();
    final AtomicInteger calls = new AtomicInteger();
    volatile boolean configured = true;
    volatile boolean failing;
    /** An account whose fetch throws, while the rest answer. */
    volatile UUID failingFor;

    FakeCashier(Source source) {
        this.source = source;
    }

    void reset() {
        held.clear();
        calls.set(0);
        configured = true;
        failing = false;
        failingFor = null;
    }

    @Override
    public Source source() {
        return source;
    }

    @Override
    public boolean configured() {
        return configured;
    }

    @Override
    public List<SubscriptionSnapshot> fetch(UUID userId) {
        calls.incrementAndGet();
        if (failing || userId.equals(failingFor)) {
            throw new CashierUnavailableException("the cashier cannot be reached");
        }
        return held.getOrDefault(userId, List.of());
    }
}
