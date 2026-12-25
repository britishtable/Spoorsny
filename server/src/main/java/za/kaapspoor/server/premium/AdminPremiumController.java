package za.kaapspoor.server.premium;

import java.util.List;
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
import za.kaapspoor.server.premium.PremiumDtos.AccountLookUp;
import za.kaapspoor.server.premium.PremiumDtos.AdminAccount;
import za.kaapspoor.server.premium.PremiumDtos.Grant;
import za.kaapspoor.server.premium.PremiumDtos.GrantWrite;
import za.kaapspoor.server.premium.PremiumDtos.TesterCode;
import za.kaapspoor.server.premium.PremiumDtos.TesterCodeWrite;

/** Reached only with the ADMIN role; see SecurityConfig. */
@RestController
@RequestMapping(path = "/api/v1/admin/premium", produces = MediaType.APPLICATION_JSON_VALUE)
public class AdminPremiumController {

    private final GrantService grants;
    private final TesterCodeService codes;

    AdminPremiumController(GrantService grants, TesterCodeService codes) {
        this.grants = grants;
        this.codes = codes;
    }

    /**
     * The account with exactly that email. 404 when there is none. A POST although it changes nothing: the
     * email is in the body, because the address of a request is written to access logs.
     */
    @PostMapping("/accounts/look-up")
    public AdminAccount account(@RequestBody(required = false) AccountLookUp body) {
        return grants.find(body == null ? null : body.email());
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

    @PostMapping("/tester-codes")
    @ResponseStatus(HttpStatus.CREATED)
    public TesterCode makeCode(@AuthenticationPrincipal Jwt jwt, @RequestBody TesterCodeWrite body) {
        return codes.make(body, me(jwt));
    }

    /** Every code, newest first. */
    @GetMapping("/tester-codes")
    public List<TesterCode> codes() {
        return codes.list();
    }

    /** Stops new uses of a code now. People who already used it keep what they have. */
    @DeleteMapping("/tester-codes/{code}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void closeCode(@PathVariable String code) {
        codes.close(code);
    }

    private static UUID me(Jwt jwt) {
        return UUID.fromString(jwt.getSubject());
    }
}
