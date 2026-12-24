package za.kaapspoor.server.hike;

import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import za.kaapspoor.server.hike.SharedHikeDtos.FriendHikePage;
import za.kaapspoor.server.hike.SharedHikeDtos.SharedHike;

/** Other people's hikes: read-only, and only what {@link HikeAccess} allows. */
@RestController
@RequestMapping(path = "/api/v1", produces = MediaType.APPLICATION_JSON_VALUE)
public class SharedHikeController {

    private final SharedHikeService service;

    SharedHikeController(SharedHikeService service) {
        this.service = service;
    }

    /** One hike as the caller may see it; 404 when they may not, in the same words as an unknown id. */
    @GetMapping("/hikes/{id}/shared")
    public SharedHike sharedHike(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        return service.hike(UUID.fromString(jwt.getSubject()), id);
    }

    /**
     * The caller's friends' finished, shared hikes, newest finished first. {@code before} is the {@code next}
     * of the page before; {@code limit} is at most 50.
     */
    @GetMapping("/friends/hikes")
    public FriendHikePage friendsHikes(@AuthenticationPrincipal Jwt jwt,
            @RequestParam(required = false) String before,
            @RequestParam(defaultValue = "20") int limit) {
        return service.friendsHikes(UUID.fromString(jwt.getSubject()), before, limit);
    }
}
