package za.kaapspoor.server.premium;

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
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import za.kaapspoor.server.premium.PremiumDtos.AdminAccount;
import za.kaapspoor.server.premium.PremiumDtos.Grant;
import za.kaapspoor.server.premium.PremiumDtos.GrantWrite;

/** Reached only with the ADMIN role; see SecurityConfig. */
@RestController
@RequestMapping(path = "/api/v1/admin/premium", produces = MediaType.APPLICATION_JSON_VALUE)
public class AdminPremiumController {

    private final GrantService grants;

    AdminPremiumController(GrantService grants) {
        this.grants = grants;
    }

    /** The account with exactly that email. 404 when there is none. */
    @GetMapping("/accounts")
    public AdminAccount account(@RequestParam String email) {
        return grants.find(email);
    }

    @PostMapping("/grants")
    @ResponseStatus(HttpStatus.CREATED)
    public Grant give(@AuthenticationPrincipal Jwt jwt, @RequestBody GrantWrite body) {
        return grants.give(body, me(jwt));
    }

    /** Ends a grant now. Ending it twice is the same as once. */
    @DeleteMapping("/grants/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void revoke(@PathVariable UUID id) {
        grants.revoke(id);
    }

    private static UUID me(Jwt jwt) {
        return UUID.fromString(jwt.getSubject());
    }
}
