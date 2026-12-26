package za.kaapspoor.server.premium.revenuecat;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.swagger.v3.oas.annotations.Hidden;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.premium.BillingEvents;
import za.kaapspoor.server.premium.Source;
import za.kaapspoor.server.premium.SubscriptionSync;
import za.kaapspoor.server.premium.TrialReminder;
import za.kaapspoor.server.web.BadRequestException;

/**
 * RevenueCat saying that something changed (https://www.revenuecat.com/docs/integrations/webhooks). Nothing it
 * says is written down but that it said it: the accounts it names are read from RevenueCat afresh. An answer
 * other than 200 is sent again, up to five times over about 80 minutes.
 */
@RestController
@Hidden // not the app's to call, so not in the contract its client is made from
public class RevenueCatWebhook {

    private static final Logger log = LoggerFactory.getLogger(RevenueCatWebhook.class);

    private final RevenueCatProperties properties;
    private final SubscriptionSync sync;
    private final BillingEvents events;
    private final TrialReminder reminder;
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    RevenueCatWebhook(RevenueCatProperties properties, SubscriptionSync sync, BillingEvents events,
            TrialReminder reminder, JdbcTemplate jdbc, ObjectMapper json) {
        this.properties = properties;
        this.sync = sync;
        this.events = events;
        this.reminder = reminder;
        this.jdbc = jdbc;
        this.json = json;
    }

    @PostMapping("/api/v1/billing/revenuecat")
    public void event(@RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestBody(required = false) String body) {
        if (!properties.configured()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        // Before the body is looked at. Compared in the same time however much of it is right.
        if (authorization == null || !MessageDigest.isEqual(authorization.getBytes(StandardCharsets.UTF_8),
                properties.webhookSecret().getBytes(StandardCharsets.UTF_8))) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        JsonNode event = read(body);
        String id = event.path("id").asText("");
        String type = event.path("type").asText("");
        if (id.isBlank() || type.isBlank()) {
            throw new BadRequestException("Not a RevenueCat event");
        }
        List<UUID> accounts = accounts(event);
        if (events.seen(Source.PLAY, id)) {
            return;
        }
        try {
            for (UUID account : accounts) {
                sync.ask(account, Source.PLAY);
                reminder.remind(account);
            }
        } catch (RuntimeException e) {
            log.warn("Could not act on RevenueCat's {} event; it will be sent again", type, e);
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        // Last of all: written any earlier, a server stopped in between would take the next try for a repeat and
        // drop it. Two of the same at once are both acted on, which does no harm: each only asks how things stand.
        events.firstSight(Source.PLAY, id, type, accounts.isEmpty() ? null : accounts.get(0));
    }

    private JsonNode read(String body) {
        try {
            JsonNode event = body == null ? null : json.readTree(body).path("event");
            if (event != null && event.isObject()) {
                return event;
            }
        } catch (JsonProcessingException e) {
            // Answered below; what was sent is not repeated in the log.
        }
        throw new BadRequestException("Not a RevenueCat event");
    }

    /**
     * The accounts the event is about that exist here. Asking RevenueCat about anyone else would make them a
     * customer there, so an id we don't know, and a deleted account's, is passed over.
     */
    private List<UUID> accounts(JsonNode event) {
        Set<UUID> named = new LinkedHashSet<>();
        for (String field : List.of("app_user_id", "original_app_user_id")) {
            add(named, event.path(field));
        }
        for (String field : List.of("aliases", "transferred_from", "transferred_to")) {
            event.path(field).forEach(id -> add(named, id));
        }
        return named.stream().filter(id -> Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists (select 1 from app_user where id = ? and deleted_at is null)", Boolean.class, id))).toList();
    }

    private static void add(Set<UUID> named, JsonNode id) {
        try {
            named.add(UUID.fromString(id.asText("")));
        } catch (IllegalArgumentException e) {
            // RevenueCat's own made-up id for a phone nobody is signed in on.
        }
    }
}
