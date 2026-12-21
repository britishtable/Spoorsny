package za.kaapspoor.server.auth;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.OAuth2ErrorCodes;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidatorResult;
import org.springframework.security.oauth2.jwt.Jwt;

/**
 * Refuses an access token whose account is deleted, or which was issued before the account's sessions were
 * last ended ({@code app_user.sessions_revoked_at}). Without it a token outlived a password reset or a
 * deletion by up to its 15 minutes. One primary-key lookup per authenticated request.
 *
 * <p>Token times are whole seconds and the revocation time is stored truncated to the second, so a token
 * issued in the same second as a revocation is accepted: the one just issued after it must work, and a
 * thief's token from that very second is the price.
 */
class LiveSessionValidator implements OAuth2TokenValidator<Jwt> {

    private static final OAuth2Error ENDED = new OAuth2Error(OAuth2ErrorCodes.INVALID_TOKEN, "The session has ended", null);

    private final JdbcTemplate jdbc;

    LiveSessionValidator(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public OAuth2TokenValidatorResult validate(Jwt jwt) {
        UUID user;
        try {
            user = UUID.fromString(jwt.getSubject());
        } catch (IllegalArgumentException | NullPointerException e) {
            return OAuth2TokenValidatorResult.failure(ENDED);
        }
        Instant issued = jwt.getIssuedAt();
        List<Boolean> live = jdbc.query("select deleted_at is null and (sessions_revoked_at is null or sessions_revoked_at <= ?)"
                        + " from app_user where id = ?",
                (rs, n) -> rs.getBoolean(1), issued == null ? new Timestamp(0) : Timestamp.from(issued), user);
        return !live.isEmpty() && live.get(0) ? OAuth2TokenValidatorResult.success() : OAuth2TokenValidatorResult.failure(ENDED);
    }
}
