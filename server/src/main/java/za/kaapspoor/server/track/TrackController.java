package za.kaapspoor.server.track;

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
import za.kaapspoor.server.track.TrackDtos.Track;
import za.kaapspoor.server.track.TrackDtos.TrackChanges;
import za.kaapspoor.server.track.TrackDtos.TrackWrite;

@RestController
@RequestMapping(path = "/api/v1/tracks", produces = MediaType.APPLICATION_JSON_VALUE)
public class TrackController {

    private final TrackService service;

    TrackController(TrackService service) {
        this.service = service;
    }

    /** A signed PUT for the track's gzipped file. */
    @PostMapping("/{id}/upload")
    public Signed upload(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        return service.uploadUrl(UUID.fromString(jwt.getSubject()), id);
    }

    /** Always 200 with the server's current track, whether or not this write won. */
    @PutMapping("/{id}")
    public Track put(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @RequestBody TrackWrite body) {
        return service.upsert(UUID.fromString(jwt.getSubject()), id, body);
    }

    @GetMapping
    public TrackChanges changes(
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam(defaultValue = "0") long since,
            @RequestParam(defaultValue = "500") int limit) {
        return service.changes(UUID.fromString(jwt.getSubject()), since, limit);
    }

    /** A signed GET for the track's file; owner only. */
    @GetMapping("/{id}/file")
    public Signed file(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        return service.fileUrl(UUID.fromString(jwt.getSubject()), id);
    }
}
