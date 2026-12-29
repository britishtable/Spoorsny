package za.kaapspoor.server.hike;

import static io.swagger.v3.oas.annotations.media.Schema.AdditionalPropertiesValue.TRUE;
import static io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED;

import com.fasterxml.jackson.annotation.JsonInclude;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import za.kaapspoor.server.hike.ReviewAnswers.Difficulty;
import za.kaapspoor.server.hike.ReviewAnswers.Navigation;
import za.kaapspoor.server.hike.ReviewAnswers.Safety;
import za.kaapspoor.server.hike.ReviewAnswers.Water;

public final class HikeDtos {

    private HikeDtos() {}

    /** Mirrors JournalPlan in app/src/lib/data/types.ts, whose absent legs are omitted, never null. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record HikePlan(String approach, String main, String exit, @Schema(requiredMode = REQUIRED) boolean reversed) {}

    /** A hike's review. Every answer is optional and an unanswered one is omitted, never null. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Review(
            Difficulty difficulty,
            Integer enjoyment,
            Safety safety,
            String safetyNote,
            Navigation navigation,
            Water water,
            String note) {}

    /** Everything the client may set. Required fields are checked by the service (a missing one is a 400). */
    public record HikeWrite(
            @Schema(types = {"string", "null"}) String routeId,
            @Schema(types = {"string", "null"}, format = "date") LocalDate date,
            @Schema(requiredMode = REQUIRED) String notes,
            @Schema(requiredMode = REQUIRED) Visibility visibility,
            Visibility notesVisibility,
            @Schema(description = "Up to 120 characters; defaults to empty") String title,
            @Schema(description = "Up to 5,000 characters; defaults to empty") String description,
            @Schema(description = "Others don't see where the hike's line starts and ends. True is taken unless"
                    + " the whole write is older than what is stored and so not taken: the answer then shows the ends, and the"
                    + " app sends the hiding again as a new edit. False is taken for a new hike, and for one stored as true only with"
                    + " showEndsChosen; otherwise the stored true"
                    + " stays, with the stored summary, and the answer says so. Omitted, it keeps the stored one, which is"
                    + " false in a new hike")
                    Boolean hideEnds,
            @Schema(types = {"string", "null"}, format = "uuid") UUID trackId,
            HikePlan plan,
            @Schema(types = {"string", "null"}, format = "date-time") Instant startedAt,
            @Schema(types = {"string", "null"}, format = "date-time") Instant finishedAt,
            @Schema(requiredMode = REQUIRED) Instant updatedAt,
            @Schema(requiredMode = REQUIRED) boolean deleted,
            Review review,
            @Schema(types = {"object", "null"}, additionalProperties = TRUE, description = "At most 64 KB; omitted or null keeps the stored one")
                    Map<String, Object> summary,
            @Schema(description = "The hiker chose who sees this hike in an app that says hikes logged by hand are shown."
                    + " Until then one with no start and finish time is its owner's alone. Omitted, from an older app, it"
                    + " keeps the stored one unless the hike is shared more widely")
                    Boolean shareConfirmed,
            @Schema(description = "The hike's map picture leads its photos. Omitted, from an older app, it keeps the stored one")
                    Boolean routeFirst,
            @Schema(description = "The hiker turned hiding the ends off in this edit. Without it, from an older app or a"
                    + " phone with an old copy of the hike, hidden ends stay hidden")
                    Boolean showEndsChosen) {}

    /** The server's current state of one hike. Always carries every field; the nullable ones are null, not absent. */
    public record Hike(
            @Schema(requiredMode = REQUIRED) UUID id,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}) String routeId,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}, format = "date") LocalDate date,
            @Schema(requiredMode = REQUIRED) String notes,
            @Schema(requiredMode = REQUIRED) Visibility visibility,
            @Schema(requiredMode = REQUIRED, description = "Always PRIVATE") Visibility notesVisibility,
            @Schema(requiredMode = REQUIRED) String title,
            @Schema(requiredMode = REQUIRED) String description,
            @Schema(requiredMode = REQUIRED) boolean hideEnds,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}, format = "uuid") UUID trackId,
            @Schema(requiredMode = REQUIRED) HikePlan plan,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}, format = "date-time") Instant startedAt,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}, format = "date-time") Instant finishedAt,
            @Schema(requiredMode = REQUIRED) Instant updatedAt,
            @Schema(requiredMode = REQUIRED) boolean deleted,
            @Schema(requiredMode = REQUIRED) long revision,
            @Schema(requiredMode = REQUIRED) Review review,
            @Schema(types = {"object", "null"}, additionalProperties = TRUE) Map<String, Object> summary,
            @Schema(requiredMode = REQUIRED) boolean shareConfirmed,
            @Schema(description = "The hike's map picture leads its photos") boolean routeFirst,
            @Schema(description = "A map picture is kept of the line friends get now. False with no line to draw, too")
                    boolean mapPictureCurrent) {}

    public record HikeChanges(
            @Schema(requiredMode = REQUIRED) List<Hike> hikes,
            @Schema(requiredMode = REQUIRED) long next,
            @Schema(requiredMode = REQUIRED) boolean hasMore) {}
}
