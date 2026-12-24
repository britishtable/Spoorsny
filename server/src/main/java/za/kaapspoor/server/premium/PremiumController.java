package za.kaapspoor.server.premium;

import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.premium.PremiumDtos.PremiumResponse;

@RestController
@RequestMapping(path = "/api/v1/me/premium", produces = MediaType.APPLICATION_JSON_VALUE)
public class PremiumController {

    private final PremiumService premium;

    PremiumController(PremiumService premium) {
        this.premium = premium;
    }

    /** Whether the signed-in account has premium. A deleted account is 401, as on {@code /me}. */
    @GetMapping
    public PremiumResponse get(@AuthenticationPrincipal Jwt jwt) {
        return premium.answer(UUID.fromString(jwt.getSubject()))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED));
    }
}
