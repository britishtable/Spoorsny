package za.kaapspoor.server.friends;

import static io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.UUID;

public final class FriendDtos {

    private FriendDtos() {}

    /** How the caller stands with a person. A request the caller declined is NONE; one the caller sent and was declined stays REQUEST_SENT. */
    public enum Relation { NONE, FRIEND, REQUEST_SENT, REQUEST_RECEIVED }

    public record Person(
            @Schema(requiredMode = REQUIRED) UUID id,
            @Schema(requiredMode = REQUIRED) String displayName,
            @Schema(requiredMode = REQUIRED) String initials,
            @Schema(requiredMode = REQUIRED) int mutualFriends,
            @Schema(requiredMode = REQUIRED) Relation relation) {}
}
