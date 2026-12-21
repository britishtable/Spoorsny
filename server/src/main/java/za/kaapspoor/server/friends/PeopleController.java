package za.kaapspoor.server.friends;

import java.util.List;
import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import za.kaapspoor.server.friends.FriendDtos.Person;

@RestController
@RequestMapping(path = "/api/v1/people", produces = MediaType.APPLICATION_JSON_VALUE)
public class PeopleController {

    private final PeopleSearchService service;

    PeopleController(PeopleSearchService service) {
        this.service = service;
    }

    @GetMapping("/search")
    public List<Person> search(@AuthenticationPrincipal Jwt jwt, @RequestParam(defaultValue = "") String q) {
        return service.search(UUID.fromString(jwt.getSubject()), q);
    }
}
