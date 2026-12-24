package za.kaapspoor.server.premium;

import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import za.kaapspoor.server.premium.PremiumDtos.PremiumResponse;
import za.kaapspoor.server.premium.PremiumDtos.TesterCodeUse;

@RestController
@RequestMapping(path = "/api/v1/me/premium/tester-code", produces = MediaType.APPLICATION_JSON_VALUE)
public class TesterCodeController {

    private final TesterCodeService codes;
    private final TesterCodeLimiter limiter;

    TesterCodeController(TesterCodeService codes, TesterCodeLimiter limiter) {
        this.codes = codes;
        this.limiter = limiter;
    }

    /** Uses a tester code for the signed-in account and answers with its premium afterwards. */
    @PostMapping
    public PremiumResponse use(@AuthenticationPrincipal Jwt jwt, @RequestBody(required = false) TesterCodeUse body) {
        UUID me = UUID.fromString(jwt.getSubject());
        limiter.check(me);
        return codes.use(me, body == null ? null : body.code());
    }
}
