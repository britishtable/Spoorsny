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
import za.kaapspoor.server.premium.PremiumDtos.PremiumRecord;
import za.kaapspoor.server.premium.PremiumDtos.PremiumResponse;
import za.kaapspoor.server.web.RateLimits;
import za.kaapspoor.server.web.RateLimits.Limit;

@RestController
@RequestMapping(path = "/api/v1/me/premium", produces = MediaType.APPLICATION_JSON_VALUE)
public class PremiumController {

    private final PremiumService premium;
    private final PremiumRecords records;
    private final RateLimits limits;

    PremiumController(PremiumService premium, PremiumRecords records, RateLimits limits) {
        this.premium = premium;
        this.records = records;
        this.limits = limits;
    }

    /** Whether the signed-in account has premium. A deleted account is 401, as on {@code /me}. */
    @GetMapping
    public PremiumResponse get(@AuthenticationPrincipal Jwt jwt) {
        limits.hit(Limit.PREMIUM_READ_ACCOUNT, jwt.getSubject());
        return premium.answer(UUID.fromString(jwt.getSubject()))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED));
    }

    /** Everything kept about the signed-in account's premium, for "Export my data", whatever the mode. */
    @GetMapping("/record")
    public PremiumRecord record(@AuthenticationPrincipal Jwt jwt) {
        limits.hit(Limit.PREMIUM_RECORD_ACCOUNT, jwt.getSubject());
        return records.of(UUID.fromString(jwt.getSubject()))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED));
    }
}
