package za.kaapspoor.server.friends;

import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import za.kaapspoor.server.friends.FriendDtos.FriendsOverview;
import za.kaapspoor.server.friends.FriendDtos.Person;
import za.kaapspoor.server.friends.FriendDtos.SendRequest;
import za.kaapspoor.server.web.BadRequestException;

@RestController
@RequestMapping(path = "/api/v1/friends", produces = MediaType.APPLICATION_JSON_VALUE)
public class FriendController {

    private final FriendService service;

    FriendController(FriendService service) {
        this.service = service;
    }

    @GetMapping
    public FriendsOverview overview(@AuthenticationPrincipal Jwt jwt) {
        return service.overview(me(jwt));
    }

    @PostMapping("/requests")
    public Person send(@AuthenticationPrincipal Jwt jwt, @RequestBody SendRequest body) {
        if (body == null || body.userId() == null) {
            throw new BadRequestException("Say who the request is for.");
        }
        return service.send(me(jwt), body.userId());
    }

    @PostMapping("/requests/{id}/accept")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void accept(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        service.accept(me(jwt), id);
    }

    @PostMapping("/requests/{id}/decline")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void decline(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        service.decline(me(jwt), id);
    }

    @DeleteMapping("/requests/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void cancel(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        service.cancel(me(jwt), id);
    }

    @DeleteMapping("/{userId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void remove(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID userId) {
        service.remove(me(jwt), userId);
    }

    private static UUID me(Jwt jwt) {
        return UUID.fromString(jwt.getSubject());
    }
}
