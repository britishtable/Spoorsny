package za.kaapspoor.server.account;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import static io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.jdbc.core.JdbcTemplate;
import za.kaapspoor.server.auth.AuthRequests;
import za.kaapspoor.server.auth.EmailVerificationService;
import za.kaapspoor.server.hike.Visibility;
import za.kaapspoor.server.photo.PhotoService;
import za.kaapspoor.server.web.RateLimits;
import za.kaapspoor.server.web.RateLimits.Limit;

@RestController
@RequestMapping(path = "/api/v1/me", produces = MediaType.APPLICATION_JSON_VALUE)
public class MeController {

    /** email is null for a provider account whose email was unverified or already taken. */
    public record MeResponse(
            @Schema(requiredMode = REQUIRED) UUID id,
            @Schema(requiredMode = REQUIRED) String displayName,
            @Schema(requiredMode = REQUIRED) String initials,
            String email,
            @Schema(requiredMode = REQUIRED) Role role,
            @Schema(requiredMode = REQUIRED) Visibility defaultHikeVisibility,
            @Schema(requiredMode = REQUIRED) boolean searchable,
            @Schema(requiredMode = REQUIRED) boolean friendsIntroSeen,
            @Schema(requiredMode = REQUIRED, description = "The email address is proven, or the account signs in with"
                    + " Google or Apple. Until then friends, search, public reviews and reports, and uploads are closed.")
                    boolean verified,
            @Schema(requiredMode = REQUIRED, description = "Bytes of this account's live photos, both sizes")
                    long photoBytes,
            @Schema(requiredMode = REQUIRED, description = "How many photos this account may add to one hike")
                    int photosPerHike,
            @Schema(requiredMode = REQUIRED, types = {"string", "null"},
                    description = "A signed link to the account's picture; null when it has none") String avatarUrl) {}

    /**
     * Each field is optional; a present displayName is validated by {@link DisplayNames#validate}.
     * friendsIntroSeen can be set true, never back to false.
     */
    public record UpdateMeRequest(
            String displayName, Visibility defaultHikeVisibility, Boolean searchable, Boolean friendsIntroSeen) {}

    /** password may be omitted by an account that has none (provider sign-in). */
    public record DeleteMeRequest(
            String password,
            @Schema(requiredMode = REQUIRED, description = "Also delete my reviews, reports and confirmations")
                    boolean removeContributions) {}

    private final AppUserRepository users;
    private final AccountDeletionService deletion;
    private final Verification verification;
    private final EmailVerificationService emailVerification;
    private final JdbcTemplate jdbc;
    private final PhotoService photos;
    private final AvatarService avatars;

    private final RateLimits limits;

    MeController(AppUserRepository users, AccountDeletionService deletion, Verification verification,
            EmailVerificationService emailVerification, RateLimits limits, JdbcTemplate jdbc, PhotoService photos,
            AvatarService avatars) {
        this.avatars = avatars;
        this.limits = limits;
        this.users = users;
        this.deletion = deletion;
        this.verification = verification;
        this.emailVerification = emailVerification;
        this.jdbc = jdbc;
        this.photos = photos;
    }

    @GetMapping
    public MeResponse get(@AuthenticationPrincipal Jwt jwt) {
        return toResponse(current(jwt));
    }

    /** Emails a new verification link, unless the address is already verified or one went out in the last minute. */
    @PostMapping("/email-verification")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void sendVerification(@AuthenticationPrincipal Jwt jwt, HttpServletRequest http) {
        limits.hit(Limit.RESEND_VERIFICATION_IP, RateLimits.clientIp(http));
        emailVerification.send(current(jwt).getId());
    }

    /** Confirms the address from the emailed link; the caller must be the account the link was sent for. */
    @PostMapping("/email-verification/confirm")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void confirmVerification(@AuthenticationPrincipal Jwt jwt,
            @Valid @RequestBody AuthRequests.EmailVerificationConfirm request, HttpServletRequest http) {
        limits.hit(Limit.CONFIRM_IP, RateLimits.clientIp(http));
        emailVerification.confirm(current(jwt).getId(), request.token());
    }

    @PatchMapping
    @Transactional
    public MeResponse update(@AuthenticationPrincipal Jwt jwt, @RequestBody UpdateMeRequest request) {
        AppUser user = current(jwt);
        if (request.displayName() != null) {
            user.rename(DisplayNames.validate(request.displayName()));
        }
        if (request.defaultHikeVisibility() != null) {
            user.setDefaultHikeVisibility(request.defaultHikeVisibility());
        }
        if (request.searchable() != null) {
            user.setSearchable(request.searchable());
        }
        if (Boolean.TRUE.equals(request.friendsIntroSeen())) {
            user.markFriendsIntroSeen();
        }
        return toResponse(user);
    }

    /** Deletes the account for good. A wrong password is 403 and changes nothing. */
    @PostMapping("/deletion")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@AuthenticationPrincipal Jwt jwt, @RequestBody DeleteMeRequest request) {
        deletion.delete(UUID.fromString(jwt.getSubject()), request.password(), request.removeContributions());
    }

    private AppUser current(Jwt jwt) {
        return users.findById(UUID.fromString(jwt.getSubject()))
                .filter(u -> u.getDeletedAt() == null)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED));
    }

    private MeResponse toResponse(AppUser u) {
        Long photoBytes = jdbc.queryForObject("select coalesce(sum(full_bytes + thumb_bytes), 0) from photo"
                + " where user_id = ? and deleted_at is null", Long.class, u.getId());
        return new MeResponse(
                u.getId(), u.getDisplayName(), DisplayNames.initials(u.getDisplayName()), u.getEmail(), u.getRole(),
                u.getDefaultHikeVisibility(), u.isSearchable(), u.isFriendsIntroSeen(),
                u.isEmailVerified() || verification.isVerified(u.getId()),
                photoBytes == null ? 0 : photoBytes, photos.perHikeLimit(u.getId()), avatars.ownUrl(u.getId()));
    }
}
