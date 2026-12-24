package za.kaapspoor.server.social;

import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import za.kaapspoor.server.social.SocialDtos.Comment;
import za.kaapspoor.server.social.SocialDtos.CommentWrite;

@RestController
@RequestMapping(path = "/api/v1/comments/{id}", produces = MediaType.APPLICATION_JSON_VALUE)
public class CommentController {

    private final CommentService service;

    CommentController(CommentService service) {
        this.service = service;
    }

    /** The author only. */
    @PatchMapping
    public Comment edit(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @RequestBody CommentWrite body) {
        return service.edit(UUID.fromString(jwt.getSubject()), id, body.body());
    }

    /** The author, or the owner of the hike it is on. */
    @DeleteMapping
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        service.delete(UUID.fromString(jwt.getSubject()), id);
    }
}
