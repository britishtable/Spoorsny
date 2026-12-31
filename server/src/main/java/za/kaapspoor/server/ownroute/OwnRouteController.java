package za.kaapspoor.server.ownroute;

import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import za.kaapspoor.server.media.MediaStore.Signed;
import za.kaapspoor.server.web.RateLimits;
import za.kaapspoor.server.web.RateLimits.Limit;
import za.kaapspoor.server.ownroute.OwnRouteDtos.OwnRoute;
import za.kaapspoor.server.ownroute.OwnRouteDtos.OwnRouteChanges;
import za.kaapspoor.server.ownroute.OwnRouteDtos.OwnRouteWrite;

@RestController
@RequestMapping(path = "/api/v1/tracks", produces = MediaType.APPLICATION_JSON_VALUE)
public class OwnRouteController {

    private final OwnRouteService service;
    private final RateLimits limits;

    OwnRouteController(OwnRouteService service, RateLimits limits) {
        this.service = service;
        this.limits = limits;
    }

    /** A signed PUT for a route's gzipped file, or a hike's under its line's file id, of exactly the declared size. */
    @PostMapping("/{id}/upload")
    public Signed upload(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id,
            @RequestBody(required = false) OwnRouteDtos.UploadRequest body) {
        UUID me = UUID.fromString(jwt.getSubject());
        limits.hit(Limit.UPLOAD_URL_ACCOUNT, me.toString());
        return service.uploadUrl(me, id, body == null ? null : body.bytes());
    }

    /** Always 200 with the server's current route, whether or not this write won. */
    @PutMapping("/{id}")
    public OwnRoute put(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @RequestBody OwnRouteWrite body) {
        return service.upsert(UUID.fromString(jwt.getSubject()), id, body);
    }

    @GetMapping
    public OwnRouteChanges changes(
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam(defaultValue = "0") long since,
            @RequestParam(defaultValue = "500") int limit) {
        return service.changes(UUID.fromString(jwt.getSubject()), since, limit);
    }

    /** A signed GET for the route's file; owner only. */
    @GetMapping("/{id}/file")
    public Signed file(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        return service.fileUrl(UUID.fromString(jwt.getSubject()), id);
    }
}
