package za.kaapspoor.server.hike;

import static io.swagger.v3.oas.annotations.media.Schema.AdditionalPropertiesValue.TRUE;
import static io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED;

import com.fasterxml.jackson.annotation.JsonInclude;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;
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

    private static final String FIGURES = "The hike's figures, with ascentM, movingS and figuresMark. The four are taken"
            + " together, and never in place of ones with a greater mark; a write older than what is stored gives them alone"
            + " when its mark is the greater. With none of the three, the stored ones stay. With a line the hike did not have"
            + " they are taken whatever the marks, and with none of the three the stored ones go";
    private static final String MARK = "What the figures were measured on and how, as the app numbers it: 100 for each"
            + " edition of the map's terrain, plus the way of measuring. Null when not known, which is less than any";

    private static final String PART = "Where on its recording the hike starts and ends. The line, its times and box, the hike's"
            + " figures and its start and finish are of this part alone, and the file has the whole recording. The line's times"
            + " and the hike's must be inside it, or the write is a 400";

    /** Where on its recording the hike starts and ends; null is the recording's own end. Both null: the whole of it again. */
    public record LinePart(
            @Schema(types = {"string", "null"}, format = "date-time") Instant from,
            @Schema(types = {"string", "null"}, format = "date-time") Instant to,
            @NotNull @Schema(description = "When the hiker last moved either. Taken as now when it is later than that") Instant movedAt) {}

    /** A hike's line as the app sends it: of its points, simplified. The points are in the file. */
    public record HikeLineWrite(
            @NotNull UUID fileId,
            @NotNull @Schema(allowableValues = {"IMPORTED", "RECORDED"}) String source,
            @Schema(types = {"string", "null"}, format = "date-time") Instant startedAt,
            @Schema(types = {"string", "null"}, format = "date-time") Instant endedAt,
            List<Double> bbox,
            List<List<List<Double>>> line,
            @Schema(description = PART + ". For the file the hike has, or when it has a part and no line, the later movedAt is taken, with all that is of the part, even from a"
                    + " write older than what is stored. An earlier one, or none, leaves all of that as it is stored, and the"
                    + " rest of the write is taken. So does one of the same movedAt with other ends. When the hike made for the recording"
                    + " has a part and is to give the line up, the narrower of the two parts is taken, with all that is of it, whichever was"
                    + " moved later; when each is wider on one side, or this one is the wider and its movedAt is still to come, no line is taken and the"
                    + " other hike keeps its own")
                    LinePart part) {}

    /** The gzipped file about to be uploaded: the signed URL accepts exactly this many bytes. */
    public record LineUploadRequest(
            @Schema(requiredMode = REQUIRED, description = "At most 5,000,000") long bytes,
            @Schema(requiredMode = REQUIRED, description = "The fileId the hike's line will have") UUID fileId) {}

    /** The line a hike has on the account. Always carries every field; the nullable ones are null, not absent. */
    public record HikeLine(
            @Schema(requiredMode = REQUIRED) UUID fileId,
            @Schema(requiredMode = REQUIRED, allowableValues = {"IMPORTED", "RECORDED"}) String source,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}, format = "date-time") Instant startedAt,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}, format = "date-time") Instant endedAt,
            @Schema(requiredMode = REQUIRED) List<Double> bbox,
            @Schema(requiredMode = REQUIRED) List<List<List<Double>>> line,
            @Schema(requiredMode = REQUIRED) long fileBytes,
            // Always sent, but not said to be required: the app's own stand-in for the server does not give it yet.
            @Schema(description = PART + ". Always there; null when neither end was ever moved") LinePart part) {}

    /** Everything the client may set. Required fields are checked by the service (a missing one is a 400). */
    public record HikeWrite(
            @Schema(types = {"string", "null"}) String routeId,
            @Schema(types = {"string", "null"}, format = "date") LocalDate date,
            @Schema(requiredMode = REQUIRED) String notes,
            @Schema(requiredMode = REQUIRED) Visibility visibility,
            Visibility notesVisibility,
            @Schema(description = "Up to 120 characters; defaults to empty") String title,
            @Schema(description = "Up to 5,000 characters; defaults to empty") String description,
            @Schema(description = "Others don't see where the hike's line starts and ends. True is taken. From a"
                    + " write older than what is stored it is taken only with a line that the write gives the hike: otherwise the answer"
                    + " shows the ends, and the app sends the hiding again as a new edit. False is taken for a new hike, and for one stored as true only with"
                    + " showEndsChosen; otherwise the stored true"
                    + " stays, with the stored summary, and the answer says so. Omitted, it keeps the stored one, which is"
                    + " false in a new hike")
                    Boolean hideEnds,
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
                    Boolean showEndsChosen,
            @Schema(description = "Taken once its file is on the account: until then everything else is saved, the stored line"
                    + " stays, and the answer has the line the hike has. Omitted, it keeps the stored one. A write older"
                    + " than what is stored gives it, with its figures and a true hideEnds and nothing else, to a hike that has none; with a part, the hike's start and"
                    + " finish too. Not when that hike is shown to more people than the write says. A hike with a part keeps it, and its line if it has one, figures, start and finish, from a write with no line. 409 when another"
                    + " hike has the file, unless that is the hike made for the recording, which gives it up; a route to follow with the file is deleted, and the hike has it")
                    HikeLineWrite line,
            @Schema(description = "The hiker deleted the line. The hike keeps its part, with its start, finish and figures. Taken even from a write older than what is stored, which then"
                    + " changes nothing else. Not together with a line")
                    Boolean lineRemoved,
            @Schema(types = {"string", "null"}, format = "uuid", description = "With lineRemoved: the fileId of the line that was deleted."
                    + " When the hike has another by now, that one stays. Omitted, whichever it has goes")
                    UUID removedFileId,
            @Schema(description = "This phone has the hike with no line, and has not heard of one. When the account has a line for it, the"
                    + " hike is then not deleted by this write, nor shown to more people than it was, nor shareConfirmed changed, nor its line removed unless removedFileId names it: the answer"
                    + " has the line, and the hiker may choose again. With no line on the account it changes nothing. Omitted, it is"
                    + " false. Not together with a line")
                    Boolean knowsNoLine,
            @Schema(types = {"number", "null"}, description = FIGURES) Double distanceM,
            @Schema(types = {"integer", "null"}) Integer ascentM,
            @Schema(types = {"integer", "null"}) Integer movingS,
            @Schema(types = {"integer", "null"}, description = MARK) Integer figuresMark) {

        /** The same write with all that is of the part of a recording from another hike, which has that part of it. */
        HikeWrite withBundle(HikeLineWrite line, Instant startedAt, Instant finishedAt, Double distanceM, Integer ascentM,
                Integer movingS, Integer figuresMark) {
            return new HikeWrite(routeId, date, notes, visibility, notesVisibility, title, description, hideEnds, plan, startedAt,
                    finishedAt, updatedAt, deleted, review, summary, shareConfirmed, routeFirst, showEndsChosen, line, lineRemoved,
                    removedFileId, knowsNoLine, distanceM, ascentM, movingS, figuresMark);
        }
    }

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
                    boolean mapPictureCurrent,
            @Schema(requiredMode = REQUIRED, description = "Null when the account has no line for the hike") HikeLine line,
            // Always sent, but not said to be required, as the line's own.
            @Schema(description = "The part of a recording that the hike is, as its line has it. It stays when the line goes, for the hike's start,"
                    + " finish and figures are still of that part; a line is then taken only with a part, of the same movedAt and ends or a later"
                    + " one. Always there; null when neither end was ever moved")
                    LinePart part,
            @Schema(requiredMode = REQUIRED, types = {"number", "null"}) Double distanceM,
            @Schema(requiredMode = REQUIRED, types = {"integer", "null"}) Integer ascentM,
            @Schema(requiredMode = REQUIRED, types = {"integer", "null"}) Integer movingS,
            @Schema(requiredMode = REQUIRED, types = {"integer", "null"}, description = MARK) Integer figuresMark) {}

    public record HikeChanges(
            @Schema(requiredMode = REQUIRED) List<Hike> hikes,
            @Schema(requiredMode = REQUIRED) long next,
            @Schema(requiredMode = REQUIRED) boolean hasMore) {}
}
