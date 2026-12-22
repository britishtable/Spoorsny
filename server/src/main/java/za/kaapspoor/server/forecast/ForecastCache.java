package za.kaapspoor.server.forecast;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.stereotype.Component;

/**
 * MET's last answer per position, in memory (a restart forgets them, which is fine). Only the most
 * recently used {@value #MAX_ENTRIES} are kept: positions come from the public, and a body is large.
 */
@Component
public class ForecastCache {

    static final int MAX_ENTRIES = 300;

    /** One position's answer. Lock the slot while refreshing it, so a position is asked for once at a time. */
    static final class Slot {
        MetAnswer answer;
        /** After a failed call: the position is not asked for again before this. */
        Instant retryAt = Instant.MIN;
    }

    private final Map<MetKey, Slot> slots = new LinkedHashMap<>(16, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<MetKey, Slot> eldest) {
            return size() > MAX_ENTRIES;
        }
    };

    /** The position's slot if it has one, else null. */
    synchronized Slot find(MetKey key) {
        return slots.get(key);
    }

    synchronized Slot slot(MetKey key) {
        return slots.computeIfAbsent(key, k -> new Slot());
    }
}
