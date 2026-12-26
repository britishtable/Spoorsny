package za.kaapspoor.server.profile;

import java.util.List;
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
import za.kaapspoor.server.profile.ProfileDtos.Profile;
import za.kaapspoor.server.profile.ProfileDtos.ProfilePlace;
import za.kaapspoor.server.web.RateLimits;
import za.kaapspoor.server.web.RateLimits.Limit;

/** People's profiles, the caller's own included. 404, in one set of words, for anyone who has none for the caller. */
@RestController
@RequestMapping(path = "/api/v1/people/{id}", produces = MediaType.APPLICATION_JSON_VALUE)
public class ProfileController {

    private final ProfileService service;
    private final RateLimits limits;

    ProfileController(ProfileService service, RateLimits limits) {
        this.service = service;
        this.limits = limits;
    }

    @GetMapping("/profile")
    public Profile profile(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        limits.hit(Limit.PROFILE_ACCOUNT, jwt.getSubject());
        return service.profile(UUID.fromString(jwt.getSubject()), id);
    }

    /**
     * The hikes the person has walked that the caller may see, latest day first; for the caller's own, all of them.
     * Paged as the list of friends' hikes is.
     */
    @GetMapping("/hikes")
    public FriendHikePage profileHikes(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id,
            @RequestParam(required = false) String before,
            @RequestParam(defaultValue = "20") int limit) {
        return service.hikes(UUID.fromString(jwt.getSubject()), id, before, limit);
    }

    /** The person's places in one region that the caller may see, by name. Nobody but the person, for now. */
    @GetMapping("/places")
    public List<ProfilePlace> profilePlaces(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id,
            @RequestParam String region) {
        return service.places(UUID.fromString(jwt.getSubject()), id, region);
    }
}
