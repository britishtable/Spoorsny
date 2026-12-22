package za.kaapspoor.server.auth;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import za.kaapspoor.server.account.ClaimedAccount;
import za.kaapspoor.server.account.Emails;
import za.kaapspoor.server.mail.Mailer;
import za.kaapspoor.server.web.BadRequestException;

/**
 * A forgotten password is replaced through a link emailed to the account's address. The link works
 * once, for an hour, and only its hash is stored. Asking never says whether the address has an account.
 */
@Service
public class PasswordResetService {

    static final Duration LINK_LIFE = Duration.ofHours(1);
    /** One email a minute per account, so the form cannot be used to flood someone's inbox. */
    static final Duration ASK_AGAIN_AFTER = Duration.ofMinutes(1);
    static final String SPENT = "This link has expired or was already used. Ask for a new one.";

    private static final Logger log = LoggerFactory.getLogger(PasswordResetService.class);

    private final JdbcTemplate jdbc;
    private final Mailer mailer;
    private final TokenService tokens;
    private final Clock clock;
    private final String webBaseUrl;
    private final SecureRandom random = new SecureRandom();
    private final BCryptPasswordEncoder encoder = new BCryptPasswordEncoder();

    private final ClaimedAccount claimed;

    PasswordResetService(JdbcTemplate jdbc, Mailer mailer, TokenService tokens, Clock clock,
            @Value("${kaapspoor.web-base-url}") String webBaseUrl, ClaimedAccount claimed) {
        this.claimed = claimed;
        this.jdbc = jdbc;
        this.mailer = mailer;
        this.tokens = tokens;
        this.clock = clock;
        this.webBaseUrl = webBaseUrl.replaceAll("/+$", "");
    }

    /** Emails a link if the address has an account. Never throws for an unknown address or a failed send. */
    public void request(String email) {
        String address = Emails.normalise(email);
        List<UUID> found = jdbc.query("select id from app_user where email = ? and deleted_at is null",
                (rs, n) -> rs.getObject(1, UUID.class), address);
        if (found.isEmpty()) return;
        UUID userId = found.get(0);
        Instant now = clock.instant();
        Integer recent = jdbc.queryForObject("select count(*) from password_reset where user_id = ? and created_at > ?",
                Integer.class, userId, Timestamp.from(now.minus(ASK_AGAIN_AFTER)));
        if (recent != null && recent > 0) return;

        byte[] raw = new byte[32];
        random.nextBytes(raw);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
        UUID id = UUID.randomUUID();
        jdbc.update("delete from password_reset where user_id = ?", userId);
        jdbc.update("insert into password_reset (id, user_id, token_hash, expires_at, created_at) values (?, ?, ?, ?, ?)",
                id, userId, hash(token), Timestamp.from(now.plus(LINK_LIFE)), Timestamp.from(now));
        try {
            // The token rides in the fragment, which browsers never send to the site's host.
            mailer.send(address, "Reset your Spoorsny password", """
                    Someone asked to reset the password for the Spoorsny account with this email address.

                    To choose a new password, open this link within 1 hour:

                    %s/reset-password#token=%s

                    If that wasn't you, ignore this email and your password stays as it is.
                    """.formatted(webBaseUrl, token));
        } catch (RuntimeException e) {
            // No link is left behind that nobody received, and asking again is not held back.
            jdbc.update("delete from password_reset where id = ?", id);
            log.warn("Password reset email could not be sent: {}", e.toString());
        }
    }

    /** Sets the new password and ends every session. A spent, expired or unknown token is a 400. */
    @Transactional
    public void confirm(String token, String newPassword) {
        List<UUID> found = jdbc.query(
                "select r.user_id from password_reset r join app_user u on u.id = r.user_id"
                        + " where r.token_hash = ? and r.expires_at > ? and u.deleted_at is null for update of r",
                (rs, n) -> rs.getObject(1, UUID.class), hash(token), Timestamp.from(clock.instant()));
        if (found.isEmpty()) throw new BadRequestException(SPENT);
        UUID userId = found.get(0);
        boolean wasVerified = Boolean.TRUE.equals(
                jdbc.queryForObject("select email_verified from app_user where id = ?", Boolean.class, userId));
        // Whoever opened the link has shown the address is theirs.
        jdbc.update("update app_user set password_hash = ?, email_verified = true where id = ?",
                encoder.encode(newPassword), userId);
        jdbc.update("delete from password_reset where user_id = ?", userId);
        tokens.revokeAllForUser(userId);
        if (!wasVerified) {
            // Whoever registered the address never proved it, and may have built friendships to inherit.
            claimed.dropWhatOthersCanReach(userId, OidcAuthService.FALLBACK_NAME);
        } else {
            // A reset may follow a stolen password: links the thief made stop working with their sessions.
            jdbc.update("delete from friend_invite where user_id = ?", userId);
        }
    }

    private static byte[] hash(String token) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }
}
