package za.kaapspoor.server.friends;

import static io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED;

import com.fasterxml.jackson.annotation.JsonInclude;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class FriendDtos {

    private FriendDtos() {}

    /** How the caller stands with a person. A request the caller declined is NONE; one the caller sent and was declined stays REQUEST_SENT. */
    public enum Relation { NONE, FRIEND, REQUEST_SENT, REQUEST_RECEIVED }

    /**
     * avatarUrl is a signed link to the person's picture, good for up to an hour; null when they have none.
     * supporter is true for someone who pays for Premium and lets it show, on a profile, in the list of friends and
     * beside a comment; everywhere else, and for everyone else, it is absent.
     */
    public record Person(
            @Schema(requiredMode = REQUIRED) UUID id,
            @Schema(requiredMode = REQUIRED) String displayName,
            @Schema(requiredMode = REQUIRED) String initials,
            @Schema(requiredMode = REQUIRED) int mutualFriends,
            @Schema(requiredMode = REQUIRED) Relation relation,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}) String avatarUrl,
            @JsonInclude(JsonInclude.Include.NON_NULL) Boolean supporter) {

        public Person(UUID id, String displayName, String initials, int mutualFriends, Relation relation, String avatarUrl) {
            this(id, displayName, initials, mutualFriends, relation, avatarUrl, null);
        }

        /** The same person with the supporter badge. */
        public Person asSupporter() {
            return new Person(id, displayName, initials, mutualFriends, relation, avatarUrl, true);
        }

        /** A person shown without a picture, whether or not they have one. */
        public Person(UUID id, String displayName, String initials, int mutualFriends, Relation relation) {
            this(id, displayName, initials, mutualFriends, relation, null, null);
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
