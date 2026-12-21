package za.kaapspoor.server.auth;

import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import za.kaapspoor.server.web.RateLimits;
import za.kaapspoor.server.web.RateLimits.Limit;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(path = "/api/v1/auth", produces = MediaType.APPLICATION_JSON_VALUE)
public class AuthController {

    private final PasswordAuthService passwordAuth;
    private final OidcAuthService oidcAuth;
    private final TokenService tokens;
    private final PasswordResetService passwordReset;
    private final EmailVerificationService emailVerification;
    private final RateLimits limits;

    AuthController(PasswordAuthService passwordAuth, OidcAuthService oidcAuth, TokenService tokens,
            PasswordResetService passwordReset, EmailVerificationService emailVerification, RateLimits limits) {
        this.limits = limits;
        this.emailVerification = emailVerification;
        this.passwordReset = passwordReset;
        this.passwordAuth = passwordAuth;
        this.oidcAuth = oidcAuth;
        this.tokens = tokens;
    }

    @PostMapping("/register")
    @ResponseStatus(HttpStatus.CREATED)
    public TokenPair register(@Valid @RequestBody AuthRequests.Register request, HttpServletRequest http) {
        limits.hit(Limit.REGISTER_IP, RateLimits.clientIp(http));
        return passwordAuth.register(request);
    }

    @PostMapping("/login")
    public TokenPair login(@Valid @RequestBody AuthRequests.Login request, HttpServletRequest http) {
        String account = RateLimits.emailKey(request.email());
        limits.check(Limit.LOGIN_FAILURES_ACCOUNT, account);
        limits.hit(Limit.LOGIN_IP, RateLimits.clientIp(http));
        try {
            return passwordAuth.login(request);
        } catch (PasswordAuthService.BadCredentialsException wrong) {
            limits.record(Limit.LOGIN_FAILURES_ACCOUNT, account);
            throw wrong;
        }
    }

    /** 201 when the token's identity created a new user, 200 when it signed in an existing one. */
    @PostMapping("/oidc")
    @ApiResponse(responseCode = "200", description = "Signed in an existing user",
            content = @Content(mediaType = MediaType.APPLICATION_JSON_VALUE,
                    schema = @Schema(implementation = TokenPair.class)))
    @ApiResponse(responseCode = "201", description = "Created a new user and signed them in",
            content = @Content(mediaType = MediaType.APPLICATION_JSON_VALUE,
                    schema = @Schema(implementation = TokenPair.class)))
    public ResponseEntity<TokenPair> oidc(@Valid @RequestBody AuthRequests.Oidc request, HttpServletRequest http) {
        limits.hit(Limit.OIDC_IP, RateLimits.clientIp(http));
        OidcAuthService.SignIn signIn = oidcAuth.signIn(request);
        return ResponseEntity.status(signIn.created() ? HttpStatus.CREATED : HttpStatus.OK).body(signIn.tokens());
    }

    @PostMapping("/refresh")
    public TokenPair refresh(@Valid @RequestBody AuthRequests.RefreshToken request, HttpServletRequest http) {
        limits.hit(Limit.REFRESH_IP, RateLimits.clientIp(http));
        return tokens.refresh(request.refreshToken());
    }

    @PostMapping("/logout")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void logout(@Valid @RequestBody AuthRequests.RefreshToken request) {
        tokens.revoke(request.refreshToken());
    }

    /** Emails a reset link if the address has an account. The answer is the same either way. */
    @PostMapping("/password-reset")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void requestPasswordReset(@Valid @RequestBody AuthRequests.PasswordReset request, HttpServletRequest http) {
        limits.hit(Limit.RESET_IP, RateLimits.clientIp(http));
        limits.hit(Limit.RESET_ACCOUNT, RateLimits.emailKey(request.email()));
        passwordReset.request(request.email());
    }

    /** Sets a new password from an emailed link, and signs every device out. */
    @PostMapping("/password-reset/confirm")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void confirmPasswordReset(@Valid @RequestBody AuthRequests.PasswordResetConfirm request, HttpServletRequest http) {
        limits.hit(Limit.CONFIRM_IP, RateLimits.clientIp(http));
        passwordReset.confirm(request.token(), request.password());
    }

    /** Confirms the email address from an emailed link. */
    @PostMapping("/email-verification/confirm")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void confirmEmail(@Valid @RequestBody AuthRequests.EmailVerificationConfirm request, HttpServletRequest http) {
        limits.hit(Limit.CONFIRM_IP, RateLimits.clientIp(http));
        emailVerification.confirm(request.token());
    }
}
