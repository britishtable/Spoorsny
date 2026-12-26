package za.kaapspoor.server.profile;

import static io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;
import za.kaapspoor.server.friends.FriendDtos.Person;

/** A person's profile, cut to what its reader may see. There is no field here for a time or a date. */
public final class ProfileDtos {

    private ProfileDtos() {}

    /**
     * hikes counts every hike walked that the reader is shown; distanceM and ascentM add up the figures the reader
     * is shown for each, and a hike with no track adds nothing. The places are the reader's own only, for now:
     * for anyone else's profile they are 0.
     */
    public record Stats(
            @Schema(requiredMode = REQUIRED) int hikes,
            @Schema(requiredMode = REQUIRED) double distanceM,
            @Schema(requiredMode = REQUIRED) int ascentM,
            @Schema(requiredMode = REQUIRED) int placesTotal,
            @Schema(requiredMode = REQUIRED) int placesThisYear) {}

    /** How many of a region's landmarks the person has been to, of how many there are. */
    public record AreaCount(
            @Schema(requiredMode = REQUIRED) String region,
            @Schema(requiredMode = REQUIRED) int been,
            @Schema(requiredMode = REQUIRED) int of) {}

    /** person.mutualFriends is always 0 here. */
    public record Profile(
            @Schema(requiredMode = REQUIRED) Person person,
            @Schema(requiredMode = REQUIRED, description = "The reader's own profile") boolean mine,
            @Schema(requiredMode = REQUIRED) Stats stats,
            @Schema(requiredMode = REQUIRED, description = "Regions with at least one place, most first")
                    List<AreaCount> places) {}

    public record PlaceRef(
            @Schema(requiredMode = REQUIRED) String landmarkId,
            @Schema(requiredMode = REQUIRED) String name,
            @Schema(requiredMode = REQUIRED) String kind,
            @Schema(requiredMode = REQUIRED) String region) {}

    /** A place and how many times, never when. */
    public record ProfilePlace(
            @Schema(requiredMode = REQUIRED) PlaceRef place,
            @Schema(requiredMode = REQUIRED) int times) {}
}
