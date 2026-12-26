package za.kaapspoor.server.premium;

import java.time.Clock;
import java.time.ZoneOffset;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** The log of what the cashiers have told us, kept so that a report sent twice is acted on once. */
@Component
public class BillingEvents {

    private final JdbcTemplate jdbc;
    private final Clock clock;

    BillingEvents(JdbcTemplate jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    /**
     * True the first time an event id is seen for that source; false on a repeat. One insert and no read
     * first, so two deliveries at the same moment cannot both be first.
     *
     * @param userId the account the event is about, or null when it names none we know
     */
    public boolean firstSight(Source source, String eventId, String type, UUID userId) {
        return jdbc.update("insert into billing_event (source, event_id, type, user_id, received_at)"
                        + " values (?, ?, ?, ?, ?) on conflict do nothing",
                source.name(), eventId, type, userId, clock.instant().atOffset(ZoneOffset.UTC)) == 1;
    }

    public boolean seen(Source source, String eventId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists (select 1 from billing_event where source = ? and event_id = ?)", Boolean.class,
                source.name(), eventId));
    }

    /** Takes back a {@link #firstSight} that could not be acted on, so that it counts when it is sent again. */
    public void forget(Source source, String eventId) {
        jdbc.update("delete from billing_event where source = ? and event_id = ?", source.name(), eventId);
    }
}
