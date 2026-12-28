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
import za.kaapspoor.server.hike.SharedHikeDtos.HikeAsFriends;
import za.kaapspoor.server.hike.SharedHikeDtos.HikeWithoutEnds;
import za.kaapspoor.server.hike.SharedHikeDtos.SharedHike;

/** Other people's hikes: read-only, and only what {@link HikeAccess} allows. */
@RestController
@RequestMapping(path = "/api/v1", produces = MediaType.APPLICATION_JSON_VALUE)
public class SharedHikeController {

    private final SharedHikeService service;

    SharedHikeController(SharedHikeService service) {
        this.service = service;
    }

    /**
     * One hike as the caller may see it; 404 when they may not, in the same words as an unknown id. With
     * {@code asFriends} the hike's owner gets what their friends get, not the whole of it, and the same 404 while
     * their friends would get one. It changes nothing for anyone else.
     */
    @GetMapping("/hikes/{id}/shared")
    public SharedHike sharedHike(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id,
            @RequestParam(defaultValue = "false") boolean asFriends) {
        return service.hike(UUID.fromString(jwt.getSubject()), id, asFriends);
    }

    /**
     * The caller's own hike without its ends, whatever its "hide the ends" says here: the phone may have just
     * changed it. 404 for anyone else's hike, and until the hike and its track's line have been sent.
     */
    @GetMapping("/hikes/{id}/without-ends")
    public HikeWithoutEnds hikeWithoutEnds(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        return service.withoutEnds(UUID.fromString(jwt.getSubject()), id);
    }

    /**
     * The caller's own hike's line exactly as its friends get it now, with the stamp a map picture drawn from it is sent
     * with. 404 for anyone else's hike; a hike with no line to show answers with nulls.
     */
    @GetMapping("/hikes/{id}/as-friends")
    public HikeAsFriends hikeAsFriends(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        return service.asFriends(UUID.fromString(jwt.getSubject()), id);
    }

    /**
     * The caller's friends' finished, shared hikes, latest day first. {@code before} is the {@code next}
     * of the page before; {@code limit} is at most 50.
     */
    @GetMapping("/friends/hikes")
    public FriendHikePage friendsHikes(@AuthenticationPrincipal Jwt jwt,
            @RequestParam(required = false) String before,
            @RequestParam(defaultValue = "20") int limit) {
        return service.friendsHikes(UUID.fromString(jwt.getSubject()), before, limit);
    }
}
