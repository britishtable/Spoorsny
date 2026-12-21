package za.kaapspoor.server.friends;

import jakarta.servlet.http.HttpServletRequest;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import za.kaapspoor.server.web.RateLimits;
import za.kaapspoor.server.web.RateLimits.Limit;
import za.kaapspoor.server.friends.FriendDtos.Invite;
import za.kaapspoor.server.friends.FriendDtos.Person;
import za.kaapspoor.server.friends.FriendDtos.RedeemRequest;

@RestController
@RequestMapping(path = "/api/v1/friends/invites", produces = MediaType.APPLICATION_JSON_VALUE)
public class InviteController {

    private final InviteService service;
    private final RateLimits limits;

    InviteController(InviteService service, RateLimits limits) {
        this.service = service;
        this.limits = limits;
    }

    @PostMapping
    public Invite create(@AuthenticationPrincipal Jwt jwt) {
        return service.create(me(jwt));
    }

    @DeleteMapping
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void reset(@AuthenticationPrincipal Jwt jwt) {
        service.reset(me(jwt));
    }

    @PostMapping("/redeem")
    public Person redeem(@AuthenticationPrincipal Jwt jwt, @RequestBody(required = false) RedeemRequest body,
            HttpServletRequest http) {
        // Invite tokens are 256-bit, so this is not about guessing one: it keeps a script from churning.
        limits.hit(Limit.REDEEM_IP, RateLimits.clientIp(http));
        limits.hit(Limit.REDEEM_ACCOUNT, jwt.getSubject());
        return service.redeem(me(jwt), body == null ? null : body.token());
    }

    private static UUID me(Jwt jwt) {
        return UUID.fromString(jwt.getSubject());
    }
}
