package za.kaapspoor.server.visit;

import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import za.kaapspoor.server.visit.VisitDtos.Visit;
import za.kaapspoor.server.visit.VisitDtos.VisitChanges;
import za.kaapspoor.server.visit.VisitDtos.VisitWrite;

/** "Been here": the caller's own visits to landmarks, ticked by hand or by a finished hike. */
@RestController
@RequestMapping(path = "/api/v1/visits", produces = MediaType.APPLICATION_JSON_VALUE)
public class VisitController {

    private final VisitService service;

    VisitController(VisitService service) {
        this.service = service;
    }

    /** Always 200 with the server's current visit, whether or not this write won. */
    @PutMapping("/{id}")
    public Visit put(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @RequestBody VisitWrite body) {
        return service.upsert(UUID.fromString(jwt.getSubject()), id, body);
    }

    /** The caller's visits changed since a revision, by-hand and from hikes together. */
    @GetMapping
    public VisitChanges changes(
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam(defaultValue = "0") long since,
            @RequestParam(defaultValue = "500") int limit) {
        return service.changes(UUID.fromString(jwt.getSubject()), since, limit);
    }
}
