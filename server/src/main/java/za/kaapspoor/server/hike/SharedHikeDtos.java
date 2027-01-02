package za.kaapspoor.server.hike;

import static io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import za.kaapspoor.server.friends.FriendDtos.Person;

/**
 * A hike as someone it is shared with gets it. There is no field here for the notes, the phone's summary
 * or the times it started and finished, so none of them can be sent by mistake.
 */
public final class SharedHikeDtos {

    private static final String OF_WHAT = " of the whole hike, as its owner reads it; with the ends hidden, for the part of the line that is sent";
    static final String DISTANCE = "Metres" + OF_WHAT;
    static final String CLIMB = "Metres climbed" + OF_WHAT;
    static final String TIME = "Seconds the hike took from its start to its finish, stops included, whether or not its ends are hidden: of the part of its"
            + " recording that is the hike, where its start or end was moved";

    private SharedHikeDtos() {}

    /**
     * One photo of a shared hike. pin is [longitude, latitude], and null when the photo has none or it lies
     * in a hidden end. For anyone but the owner it is null too on a hike whose start or end was moved, when the photo was
     * taken before that start or after that end, or at a time that is not known, or when the pin is more than 50 m from the
     * line that is the hike. takenAt is sent to the photo's owner only: for anyone else it would say when the
     * hike set out, and not to the owner either when they ask for the hike as friends get it. thumbUrl is a signed link to the 400 px file, good for an hour.
     */
    public record SharedPhoto(
            @Schema(requiredMode = REQUIRED) UUID id,
            @Schema(requiredMode = REQUIRED) String description,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}, format = "date-time") Instant takenAt,
            @Schema(requiredMode = REQUIRED) double[] pin,
            @Schema(requiredMode = REQUIRED) int width,
            @Schema(requiredMode = REQUIRED) int height,
            @Schema(requiredMode = REQUIRED) String thumbUrl) {}

    /**
     * One hike in full. line is segments of [longitude, latitude], without the hidden ends for anyone but
     * the owner, and for the owner too when they ask for it as friends get it; bbox is [west, south, east, north] of the line that is sent. The distance and climb are for
     * the line that is sent ({@link FiguresOthersSee}), and endsHidden says when that is less than the whole line; the time is the whole hike's.
     */
    public record SharedHike(
            @Schema(requiredMode = REQUIRED) UUID id,
            @Schema(requiredMode = REQUIRED) Person person,
            @Schema(requiredMode = REQUIRED) String title,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}) String routeId,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}, format = "date") LocalDate date,
            @Schema(requiredMode = REQUIRED, types = {"number", "null"}, format = "double",
                    description = DISTANCE) Double distanceM,
            @Schema(requiredMode = REQUIRED, types = {"integer", "null"}, format = "int32",
                    description = CLIMB) Integer ascentM,
            @Schema(requiredMode = REQUIRED, types = {"integer", "null"}, format = "int32",
                    description = TIME) Integer durationS,
            @Schema(requiredMode = REQUIRED) String description,
            @Schema(requiredMode = REQUIRED) HikeDtos.Review review,
            @Schema(requiredMode = REQUIRED) double[][][] line,
            @Schema(requiredMode = REQUIRED) double[] bbox,
            @Schema(requiredMode = REQUIRED) List<SharedPhoto> photos,
            @Schema(requiredMode = REQUIRED, description = "The line leaves off where the hike starts and ends, and the distance and climb are for the part sent; the time is the whole hike's")
                    boolean endsHidden,
            @Schema(requiredMode = REQUIRED, description = "It has no start and finish time: its owner logged it by hand")
                    boolean loggedByHand,
            @Schema(requiredMode = REQUIRED) boolean mine,
            MapPicture mapPicture,
            @Schema(description = "The map picture leads the photos") boolean routeFirst) {}

    /**
     * The kept picture of the hike's map, with no more of the line in it than friends get. url is a signed link, good
     * for an hour and only while the picture is of the line as it is.
     */
    public record MapPicture(
            @Schema(requiredMode = REQUIRED) String url,
            @Schema(requiredMode = REQUIRED) int width,
            @Schema(requiredMode = REQUIRED) int height) {}

    /**
     * The owner's own hike as others would be shown it with its ends hidden, for a picture they share: the line
     * without the ends, and the figures others get beside it. All but the time null when none of the line may be shown.
     */
    public record HikeWithoutEnds(
            @Schema(requiredMode = REQUIRED) double[][][] line,
            @Schema(requiredMode = REQUIRED, types = {"number", "null"}, format = "double",
                    description = DISTANCE) Double distanceM,
            @Schema(requiredMode = REQUIRED, types = {"integer", "null"}, format = "int32",
                    description = CLIMB) Integer ascentM,
            @Schema(requiredMode = REQUIRED, types = {"integer", "null"}, format = "int32",
                    description = TIME) Integer durationS) {}

    /**
     * The line of the owner's own hike exactly as its friends get it now, whoever it is shared with: whole while its
     * ends are shown, and cut while they are hidden. The hike's map picture is drawn from this and sent with the
     * stamp. Both null when friends get no line: there is then no picture to draw.
     */
    public record HikeAsFriends(
            @Schema(requiredMode = REQUIRED) double[][][] line,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}, description = "Changes whenever the line does")
                    String stamp) {}

    /** One row of the list of friends' hikes: the figures (distance and climb for the part of the line the reader is shown, the whole time) and the
     * first photos, and no line. */
    public record FriendHike(
            @Schema(requiredMode = REQUIRED) UUID id,
            @Schema(requiredMode = REQUIRED) Person person,
            @Schema(requiredMode = REQUIRED) String title,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}) String routeId,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}, format = "date") LocalDate date,
            @Schema(requiredMode = REQUIRED, types = {"number", "null"}, format = "double",
                    description = DISTANCE) Double distanceM,
            @Schema(requiredMode = REQUIRED, types = {"integer", "null"}, format = "int32",
                    description = CLIMB) Integer ascentM,
            @Schema(requiredMode = REQUIRED, types = {"integer", "null"}, format = "int32",
                    description = TIME) Integer durationS,
            @Schema(requiredMode = REQUIRED) int photoCount,
            @Schema(requiredMode = REQUIRED, description = "At most three, with no pins") List<SharedPhoto> firstPhotos,
            @Schema(requiredMode = REQUIRED) int reactionCount,
            @Schema(requiredMode = REQUIRED) int commentCount,
            @Schema(requiredMode = REQUIRED, description = "The caller has said well done") boolean reacted,
            @Schema(requiredMode = REQUIRED, description = "It has no start and finish time: its owner logged it by hand")
                    boolean loggedByHand,
            MapPicture mapPicture,
            @Schema(description = "The map picture leads the photos") boolean routeFirst) {}

    /** A page of friends' hikes, latest day first and in no telling order within a day; one with no day recorded comes after all that have one. next goes back as before for the page after; null on the last page. */
    public record FriendHikePage(
            @Schema(requiredMode = REQUIRED) List<FriendHike> hikes,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}) String next) {}
}
