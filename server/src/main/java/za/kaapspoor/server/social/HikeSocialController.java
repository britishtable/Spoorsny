package za.kaapspoor.server.social;

import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import za.kaapspoor.server.social.SocialDtos.Comment;
import za.kaapspoor.server.social.SocialDtos.CommentWrite;
import za.kaapspoor.server.social.SocialDtos.Reactions;
import za.kaapspoor.server.social.SocialDtos.TargetType;

/** Well done and comments on a hike. Who may read and who may add: {@link SocialAccess}. */
@RestController
@RequestMapping(path = "/api/v1/hikes/{id}", produces = MediaType.APPLICATION_JSON_VALUE)
public class HikeSocialController {

    private final ReactionService reactions;
    private final CommentService comments;

    HikeSocialController(ReactionService reactions, CommentService comments) {
        this.reactions = reactions;
        this.comments = comments;
    }

    /** Says well done. Saying it again changes nothing. */
    @PutMapping("/reaction")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void react(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        reactions.add(me(jwt), TargetType.HIKE, id);
    }

    @DeleteMapping("/reaction")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void unreact(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        reactions.remove(me(jwt), TargetType.HIKE, id);
    }

    @GetMapping("/reactions")
    public Reactions reactions(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        return reactions.list(me(jwt), TargetType.HIKE, id);
    }

    /** Oldest first. */
    @GetMapping("/comments")
    public List<Comment> comments(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        return comments.list(me(jwt), TargetType.HIKE, id);
    }

    @PostMapping("/comments")
    @ResponseStatus(HttpStatus.CREATED)
    public Comment comment(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @RequestBody CommentWrite body) {
        return comments.add(me(jwt), TargetType.HIKE, id, body.body());
    }

    private static UUID me(Jwt jwt) {
        return UUID.fromString(jwt.getSubject());
    }
}
