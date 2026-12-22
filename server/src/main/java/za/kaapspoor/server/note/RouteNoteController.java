package za.kaapspoor.server.note;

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
import za.kaapspoor.server.note.RouteNoteDtos.RouteNote;
import za.kaapspoor.server.note.RouteNoteDtos.RouteNoteChanges;
import za.kaapspoor.server.note.RouteNoteDtos.RouteNoteWrite;

/** A person's private notes and plan per route, synced as hikes are: put each, read the changes since. */
@RestController
@RequestMapping(path = "/api/v1/route-notes", produces = MediaType.APPLICATION_JSON_VALUE)
public class RouteNoteController {

    private final RouteNoteService service;

    RouteNoteController(RouteNoteService service) {
        this.service = service;
    }

    /** Always 200 with the server's current notes, whether or not this write won. */
    @PutMapping("/{routeId}")
    public RouteNote put(@AuthenticationPrincipal Jwt jwt, @PathVariable String routeId, @RequestBody RouteNoteWrite body) {
        return service.upsert(UUID.fromString(jwt.getSubject()), routeId, body);
    }

    @GetMapping
    public RouteNoteChanges changes(
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam(defaultValue = "0") long since,
            @RequestParam(defaultValue = "500") int limit) {
        return service.changes(UUID.fromString(jwt.getSubject()), since, limit);
    }
}
