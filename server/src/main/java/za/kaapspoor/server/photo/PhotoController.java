package za.kaapspoor.server.photo;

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
import za.kaapspoor.server.photo.PhotoDtos.Photo;
import za.kaapspoor.server.photo.PhotoDtos.PhotoChanges;
import za.kaapspoor.server.photo.PhotoDtos.PhotoUpload;
import za.kaapspoor.server.photo.PhotoDtos.PhotoUploadRequest;
import za.kaapspoor.server.web.RateLimits;
import za.kaapspoor.server.web.RateLimits.Limit;
import za.kaapspoor.server.photo.PhotoDtos.PhotoWrite;

@RestController
@RequestMapping(path = "/api/v1/photos", produces = MediaType.APPLICATION_JSON_VALUE)
public class PhotoController {

    private final PhotoService service;
    private final RateLimits limits;

    PhotoController(PhotoService service, RateLimits limits) {
        this.service = service;
        this.limits = limits;
    }

    /** Signed PUTs for the photo's two files, each of exactly the declared size. */
    @PostMapping("/{id}/upload")
    public PhotoUpload upload(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id,
            @RequestBody(required = false) PhotoUploadRequest body) {
        UUID me = UUID.fromString(jwt.getSubject());
        limits.hit(Limit.PHOTO_UPLOAD_URL_ACCOUNT, me.toString());
        return service.uploadUrls(me, id, body);
    }

    /** Always 200 with the server's current photo, whether or not this write won. */
    @PutMapping("/{id}")
    public Photo put(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @RequestBody PhotoWrite body) {
        return service.upsert(UUID.fromString(jwt.getSubject()), id, body);
    }

    @GetMapping
    public PhotoChanges changes(
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam(defaultValue = "0") long since,
            @RequestParam(defaultValue = "500") int limit) {
        return service.changes(UUID.fromString(jwt.getSubject()), since, limit);
    }

    /** A signed GET for one size of the photo, for its owner (and with plan 5, who may see its hike); 404 otherwise. */
    @GetMapping("/{id}/file")
    public Signed file(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id,
            @RequestParam(defaultValue = "thumb") String size) {
        return service.fileUrl(UUID.fromString(jwt.getSubject()), id, size);
    }
}
