package za.kaapspoor.server.premium;

import java.time.Duration;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import za.kaapspoor.server.premium.PremiumDtos.PremiumModeResponse;

/** What a phone that is signed out may know of premium: whether it is held to one free offline map. */
@RestController
@RequestMapping(path = "/api/v1/premium/mode", produces = MediaType.APPLICATION_JSON_VALUE)
public class PremiumModeController {

    static final Duration KEPT_FOR = Duration.ofMinutes(10);

    private final PremiumService premium;

    PremiumModeController(PremiumService premium) {
        this.premium = premium;
    }

    @GetMapping
    public ResponseEntity<PremiumModeResponse> premiumMode() {
        return ResponseEntity.ok().cacheControl(CacheControl.maxAge(KEPT_FOR).cachePublic())
                .body(new PremiumModeResponse(premium.signedOutRegionLimit()));
    }
}
