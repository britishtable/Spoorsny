package za.kaapspoor.server.social;

import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import za.kaapspoor.server.social.SocialDtos.FriendsActivity;
import za.kaapspoor.server.social.SocialDtos.HikeActivity;
import za.kaapspoor.server.social.SocialDtos.HikeNews;
import za.kaapspoor.server.social.SocialDtos.MyWords;

@RestController
@RequestMapping(path = "/api/v1", produces = MediaType.APPLICATION_JSON_VALUE)
public class ActivityController {

    private final ActivityService service;

    ActivityController(ActivityService service) {
        this.service = service;
    }

    /** The caller's own hikes that others have said something on since the caller last looked, newest first, at most 50. */
    @GetMapping("/activity")
    public List<HikeNews> activity(@AuthenticationPrincipal Jwt jwt) {
        return service.news(me(jwt));
    }

    /**
     * Every hike of the caller's own that anything stands said on, looked at or not: the one others spoke on last comes
     * first. Nothing is kept for it, so what is taken back, deleted or blocked is gone from here too.
     */
    @GetMapping("/activity/hikes")
    public List<HikeActivity> onMyHikes(@AuthenticationPrincipal Jwt jwt) {
        return service.onMyHikes(me(jwt));
    }

    /**
     * What there is to tell the caller beyond their own hikes, looked at or not: friends' hikes somebody commented on
     * after the caller did, and the caller's friend requests that were accepted. Each is worked out from what stands and
     * what the caller may see as they ask.
     */
    @GetMapping("/activity/friends")
    public FriendsActivity fromFriends(@AuthenticationPrincipal Jwt jwt) {
        return service.fromFriends(me(jwt));
    }

    /** The caller has looked at the news that this person accepted their request. Quiet when there is none. */
    @PostMapping("/activity/accepted/{userId}/seen")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void acceptedSeen(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID userId) {
        service.acceptedSeen(me(jwt), userId);
    }

    /**
     * The caller has looked at what was said on their own hike, or on a friend's hike they commented on. 404 for any
     * other.
     */
    @PostMapping("/hikes/{id}/activity/seen")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void seen(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        service.seen(me(jwt), id);
    }

    /** Every comment and reaction the caller has made, for "Export my data". */
    @GetMapping("/me/reactions-and-comments")
    public MyWords mine(@AuthenticationPrincipal Jwt jwt) {
        return service.mine(me(jwt));
    }

    private static UUID me(Jwt jwt) {
        return UUID.fromString(jwt.getSubject());
    }
}
