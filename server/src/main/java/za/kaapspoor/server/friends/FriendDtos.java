package za.kaapspoor.server.friends;

import static io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class FriendDtos {

    private FriendDtos() {}

    /** How the caller stands with a person. A request the caller declined is NONE; one the caller sent and was declined stays REQUEST_SENT. */
    public enum Relation { NONE, FRIEND, REQUEST_SENT, REQUEST_RECEIVED }

    /** avatarUrl is a signed link to the person's picture, good for up to an hour; null when they have none. */
    public record Person(
            @Schema(requiredMode = REQUIRED) UUID id,
            @Schema(requiredMode = REQUIRED) String displayName,
            @Schema(requiredMode = REQUIRED) String initials,
            @Schema(requiredMode = REQUIRED) int mutualFriends,
            @Schema(requiredMode = REQUIRED) Relation relation,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}) String avatarUrl) {

        /** A person shown without a picture, whether or not they have one. */
        public Person(UUID id, String displayName, String initials, int mutualFriends, Relation relation) {
            this(id, displayName, initials, mutualFriends, relation, null);
        }
    }

    public record FriendRequest(
            @Schema(requiredMode = REQUIRED) UUID id,
            @Schema(requiredMode = REQUIRED) Person person,
            @Schema(requiredMode = REQUIRED) Instant sentAt) {}

    public record FriendsOverview(
            @Schema(requiredMode = REQUIRED) List<Person> friends,
            @Schema(requiredMode = REQUIRED) List<FriendRequest> incoming,
            @Schema(requiredMode = REQUIRED) List<FriendRequest> outgoing) {}

    public record BlockedPerson(
            @Schema(requiredMode = REQUIRED) UUID id,
            @Schema(requiredMode = REQUIRED) String displayName,
            @Schema(requiredMode = REQUIRED) String initials) {}

    public record SendRequest(@Schema(requiredMode = REQUIRED) UUID userId) {}

    public record Invite(
            @Schema(requiredMode = REQUIRED) String token,
            @Schema(requiredMode = REQUIRED) Instant expiresAt) {}

    public record RedeemRequest(@Schema(requiredMode = REQUIRED) String token) {}
}
