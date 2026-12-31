package za.kaapspoor.server.hike;

import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import za.kaapspoor.server.hike.HikeDtos.LineUploadRequest;
import za.kaapspoor.server.media.MediaStore.Signed;

/** The file of points behind a hike's line, for its owner's devices. */
@RestController
@RequestMapping(path = "/api/v2/hikes/{id}/line", produces = MediaType.APPLICATION_JSON_VALUE)
public class HikeLineController {

    private final HikeService service;

    HikeLineController(HikeService service) {
        this.service = service;
    }

    /** A signed PUT for the gzipped file, of exactly the declared size. The hike need not be on the account yet. */
    @PostMapping("/upload")
    public Signed upload(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @RequestBody LineUploadRequest body) {
        return service.lineUploadUrl(UUID.fromString(jwt.getSubject()), id, body);
    }

    /** A signed GET for the file; owner only. */
    @GetMapping("/file")
    public Signed file(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        return service.lineFileUrl(UUID.fromString(jwt.getSubject()), id);
    }
}
