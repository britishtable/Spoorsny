package za.kaapspoor.server.premium;

import java.util.UUID;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.premium.PremiumDtos.FreeRegionWrite;
import za.kaapspoor.server.premium.PremiumDtos.PremiumRecord;
import za.kaapspoor.server.premium.PremiumDtos.PremiumResponse;
import za.kaapspoor.server.premium.PremiumDtos.SupporterBadgeWrite;
import za.kaapspoor.server.web.BadRequestException;
import za.kaapspoor.server.web.RateLimits;
import za.kaapspoor.server.web.RateLimits.Limit;

@RestController
@RequestMapping(path = "/api/v1/me/premium", produces = MediaType.APPLICATION_JSON_VALUE)
public class PremiumController {

    static final String NOT_AVAILABLE = "Premium can't be bought here yet.";
    static final String ANOTHERS = "This Google account's subscription belongs to another Spoorsny account."
            + " Sign in to that one, or write to us.";
    static final String NO_ANSWER = "We couldn't check with Google Play just now. Try again in a few minutes.";
    static final String CHANGED_LATELY = "Your free offline map can be changed once every 30 days.";
    static final String NOT_A_REGION = "That isn't a region.";
    static final String SHOW_OR_HIDE = "Say whether to show the badge.";

    private static final Pattern REGION_GROUP = Pattern.compile("[a-z0-9-]{1,64}");
    private static final Logger log = LoggerFactory.getLogger(PremiumController.class);

    private final PremiumService premium;
    private final SubscriptionSync sync;
    private final TrialReminder reminder;
    private final PremiumRecords records;
    private final RateLimits limits;

    PremiumController(PremiumService premium, PremiumRecords records, RateLimits limits, SubscriptionSync sync,
            TrialReminder reminder) {
        this.sync = sync;
        this.reminder = reminder;
        this.premium = premium;
        this.records = records;
        this.limits = limits;
    }

    /** Whether the signed-in account has premium. A deleted account is 401, as on {@code /me}. */
    @GetMapping
    public PremiumResponse get(@AuthenticationPrincipal Jwt jwt) {
        limits.hit(Limit.PREMIUM_READ_ACCOUNT, jwt.getSubject());
        return answer(UUID.fromString(jwt.getSubject()));
    }

    /**
     * Asks RevenueCat what Google Play holds for the account, writes it down, and answers as the GET does.
     * The app calls it after a purchase and after "Restore purchases". 404 while buying in the app is not
     * available, 409 when the subscription is another account's, 503 when RevenueCat does not answer.
     */
    @PostMapping("/refresh")
    public PremiumResponse refreshPremium(@AuthenticationPrincipal Jwt jwt) {
        limits.hit(Limit.PREMIUM_REFRESH_ACCOUNT, jwt.getSubject());
        UUID userId = UUID.fromString(jwt.getSubject());
        answer(userId); // a deleted account is not one to ask about
        if (!premium.playAvailable()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, NOT_AVAILABLE);
        }
        boolean theirs;
        try {
            theirs = sync.ask(userId, Source.PLAY);
        } catch (CashierUnavailableException e) {
            log.warn("Could not refresh the Google Play subscription of account {}", userId, e);
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, NO_ANSWER);
        }
        if (!theirs) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, ANOTHERS);
        }
        reminder.remind(userId);
        return answer(userId);
    }

    /**
     * Makes a region group the account's free offline map, and answers as the GET does. 409 when the account has
     * another, chosen less than 30 days ago: the problem's {@code premium} is then the account's answer as it stands.
     */
    @PutMapping("/free-region")
    public PremiumResponse chooseFreeRegion(@AuthenticationPrincipal Jwt jwt,
            @RequestBody(required = false) FreeRegionWrite body) {
        limits.hit(Limit.PREMIUM_READ_ACCOUNT, jwt.getSubject());
        if (body == null || body.group() == null || !REGION_GROUP.matcher(body.group()).matches()) {
            throw new BadRequestException(NOT_A_REGION);
        }
        UUID userId = UUID.fromString(jwt.getSubject());
        premium.chooseFreeRegion(userId, body.group());
        PremiumResponse now = answer(userId);
        if (!body.group().equals(now.freeRegionGroup())) {
            ResponseStatusException refused = new ResponseStatusException(HttpStatus.CONFLICT, CHANGED_LATELY);
            refused.getBody().setProperty("premium", now);
            throw refused;
        }
        return now;
    }

    /** Shows or hides the supporter badge beside the account's name, and answers as the GET does. */
    @PutMapping("/supporter-badge")
    public PremiumResponse showSupporterBadge(@AuthenticationPrincipal Jwt jwt,
            @RequestBody(required = false) SupporterBadgeWrite body) {
        limits.hit(Limit.PREMIUM_READ_ACCOUNT, jwt.getSubject());
        if (body == null || body.show() == null) {
            throw new BadRequestException(SHOW_OR_HIDE);
        }
        UUID userId = UUID.fromString(jwt.getSubject());
        premium.showSupporterBadge(userId, body.show());
        return answer(userId);
    }

    private PremiumResponse answer(UUID userId) {
        return premium.answer(userId).orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED));
    }

    /** Everything kept about the signed-in account's premium, for "Export my data", whatever the mode. */
    @GetMapping("/record")
    public PremiumRecord record(@AuthenticationPrincipal Jwt jwt) {
        limits.hit(Limit.PREMIUM_RECORD_ACCOUNT, jwt.getSubject());
        return records.of(UUID.fromString(jwt.getSubject()))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED));
    }
}
