package za.kaapspoor.server.social;

import static io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import za.kaapspoor.server.friends.FriendDtos.Person;

/**
 * What people say on each other's hikes. Nobody is told when somebody else said it, only the day: a comment
 * made as a walk ends would otherwise say when it ended.
 */
public final class SocialDtos {

    private SocialDtos() {}

    /** What can be reacted to and commented on. VISIT is for later (plan 5c). */
    public enum TargetType { HIKE, VISIT }

    /** Who said well done. count includes the caller, and people does not: mine says it for them. */
    public record Reactions(
            @Schema(requiredMode = REQUIRED) int count,
            @Schema(requiredMode = REQUIRED) boolean mine,
            @Schema(requiredMode = REQUIRED, description = "At most 50, without the caller: the caller's friends first, then by name")
                    List<Person> people) {}

    public record CommentWrite(
            @Schema(requiredMode = REQUIRED, description = "1 to 1,000 characters") String body) {}

    /** One comment as the caller sees it. date is the day it was written, in South Africa. */
    public record Comment(
            @Schema(requiredMode = REQUIRED) UUID id,
            @Schema(requiredMode = REQUIRED) Person person,
            @Schema(requiredMode = REQUIRED) String body,
            @Schema(requiredMode = REQUIRED) LocalDate date,
            @Schema(requiredMode = REQUIRED) boolean edited,
            @Schema(requiredMode = REQUIRED) boolean mine,
            @Schema(requiredMode = REQUIRED) boolean canDelete,
            @Schema(requiredMode = REQUIRED, description = "Hidden by an admin: only its author is given it") boolean hidden) {}

    /** What others said on one of the caller's hikes since the caller last looked. people is at most three, newest first. */
    public record HikeNews(
            @Schema(requiredMode = REQUIRED) UUID hikeId,
            @Schema(requiredMode = REQUIRED) String title,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}) String routeId,
            @Schema(requiredMode = REQUIRED) int newReactions,
            @Schema(requiredMode = REQUIRED) int newComments,
            @Schema(requiredMode = REQUIRED, description = "At most three of those who said it, newest first") List<Person> people) {}

    /**
     * What was said on one of the caller's hikes, seen or not. The counts are what the caller sees on the hike, their
     * own comments among them; the new ones are others' since the caller last looked. people is at most three, newest
     * first: of those who said the new ones, or of everyone when nothing is new; empty when only the caller has spoken.
     */
    public record HikeActivity(
            @Schema(requiredMode = REQUIRED) UUID hikeId,
            @Schema(requiredMode = REQUIRED) String title,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}) String routeId,
            @Schema(requiredMode = REQUIRED, description = "True while the caller's friends can open the hike") boolean shared,
            @Schema(requiredMode = REQUIRED) int reactionCount,
            @Schema(requiredMode = REQUIRED) int commentCount,
            @Schema(requiredMode = REQUIRED) int newReactions,
            @Schema(requiredMode = REQUIRED) int newComments,
            @Schema(requiredMode = REQUIRED, description = "At most three others, newest first") List<Person> people) {}

    /**
     * A friend's hike that others commented on after the caller first did. newPeople are those who did since the caller
     * last looked. people is at most three, newest first: of the new ones, or of everyone when nothing is new.
     */
    public record HikeAnswers(
            @Schema(requiredMode = REQUIRED) UUID hikeId,
            @Schema(requiredMode = REQUIRED) String title,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}) String routeId,
            @Schema(requiredMode = REQUIRED, description = "Whose hike it is") Person owner,
            @Schema(requiredMode = REQUIRED, description = "Others' comments after the caller's first") int commentCount,
            @Schema(requiredMode = REQUIRED) int newPeople,
            @Schema(requiredMode = REQUIRED, description = "At most three, newest first") List<Person> people) {}

    /** A friend who accepted the caller's request. Without the day: a list of friends does not say it either. */
    public record AcceptedRequest(
            @Schema(requiredMode = REQUIRED) Person person,
            @Schema(requiredMode = REQUIRED) boolean seen) {}

    public record FriendsActivity(
            @Schema(requiredMode = REQUIRED, description = "The hike with the newest comment first") List<HikeAnswers> answers,
            @Schema(requiredMode = REQUIRED, description = "Newest first, at most 50") List<AcceptedRequest> accepted) {}

    /** A comment of the caller's own. The hike's title and owner are null once the caller may not see it. */
    public record MyComment(
            @Schema(requiredMode = REQUIRED) UUID id,
            @Schema(requiredMode = REQUIRED) UUID hikeId,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}) String hikeTitle,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}) String hikeBy,
            @Schema(requiredMode = REQUIRED) String body,
            @Schema(requiredMode = REQUIRED) Instant writtenAt,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}, format = "date-time") Instant editedAt) {}

    /** A hike the caller reacted to. The hike's title and owner are null once the caller may not see it. */
    public record MyReaction(
            @Schema(requiredMode = REQUIRED) UUID hikeId,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}) String hikeTitle,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"}) String hikeBy,
            @Schema(requiredMode = REQUIRED) String kind,
            @Schema(requiredMode = REQUIRED) Instant at) {}

    public record MyWords(
            @Schema(requiredMode = REQUIRED) List<MyComment> comments,
            @Schema(requiredMode = REQUIRED) List<MyReaction> reactions) {}
}
