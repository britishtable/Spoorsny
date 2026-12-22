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
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import za.kaapspoor.server.mail.Mailer;
import za.kaapspoor.server.web.BadRequestException;

/**
 * Proves an email address belongs to whoever registered it, through a link emailed to it. Built like the
 * password reset: the link works once, for a day, and only its hash is stored. A newer link replaces an
 * older one, and at most one is sent a minute per account.
 */
@Service
public class EmailVerificationService {

    static final Duration LINK_LIFE = Duration.ofDays(1);
    static final Duration ASK_AGAIN_AFTER = Duration.ofMinutes(1);
    static final String SPENT = "This link has expired or was already used. Ask for a new one on the Account page.";

    private static final Logger log = LoggerFactory.getLogger(EmailVerificationService.class);

    private final JdbcTemplate jdbc;
    private final Mailer mailer;
    private final Clock clock;
    private final String webBaseUrl;
    private final SecureRandom random = new SecureRandom();

    EmailVerificationService(JdbcTemplate jdbc, Mailer mailer, Clock clock,
            @Value("${kaapspoor.web-base-url}") String webBaseUrl) {
        this.jdbc = jdbc;
        this.mailer = mailer;
        this.clock = clock;
        this.webBaseUrl = webBaseUrl.replaceAll("/+$", "");
    }

    /**
     * Emails a link if the account has an unverified address and none was sent in the last minute.
     * Never throws for a failed send: registering must not fail because email is down.
     */
    public void send(UUID userId) {
        List<String> found = jdbc.queryForList(
                "select email from app_user where id = ? and email is not null and not email_verified and deleted_at is null",
                String.class, userId);
        if (found.isEmpty()) return;
        String address = found.get(0);
        Instant now = clock.instant();
        Integer recent = jdbc.queryForObject("select count(*) from email_verification where user_id = ? and created_at > ?",
                Integer.class, userId, Timestamp.from(now.minus(ASK_AGAIN_AFTER)));
        if (recent != null && recent > 0) return;

        byte[] raw = new byte[32];
        random.nextBytes(raw);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
        UUID id = UUID.randomUUID();
        jdbc.update("delete from email_verification where user_id = ?", userId);
        jdbc.update("insert into email_verification (id, user_id, token_hash, expires_at, created_at) values (?, ?, ?, ?, ?)",
                id, userId, hash(token), Timestamp.from(now.plus(LINK_LIFE)), Timestamp.from(now));
        try {
            mailer.send(address, "Confirm your email for Spoorsny", """
                    Someone made a Spoorsny account with this email address.

                    If it was you, open this link within 24 hours, sign in to that account if asked, and tap Confirm:

                    %s/verify-email#token=%s

                    Until then you can record and keep your hikes, but not add friends or post reviews and reports.

                    If it wasn't you, don't confirm. To take the address back, use "Forgot password" on the
                    sign-in page: that ends the other person's access and clears what they set up.
                    """.formatted(webBaseUrl, token));
        } catch (RuntimeException e) {
            // No link is left behind that nobody received, and asking again is not held back.
            jdbc.update("delete from email_verification where id = ?", id);
            log.warn("Verification email could not be sent: {}", e.toString());
        }
    }

    /**
     * Marks the address verified. Only the signed-in account the link was sent for can use it: whoever owns the
     * mailbox but did not register (and so cannot sign in) is sent to "Forgot password" instead, which takes the
     * account over and clears what the registrant set up. A spent, expired, unknown or someone else's token is a 400.
     */
    @Transactional
    public void confirm(UUID userId, String token) {
        List<UUID> found = jdbc.query(
                "select v.user_id from email_verification v join app_user u on u.id = v.user_id"
                        + " where v.token_hash = ? and v.user_id = ? and v.expires_at > ? and u.deleted_at is null"
                        + " for update of v",
                (rs, n) -> rs.getObject(1, UUID.class), hash(token), userId, Timestamp.from(clock.instant()));
        if (found.isEmpty()) throw new BadRequestException(SPENT);
        jdbc.update("update app_user set email_verified = true where id = ?", userId);
        jdbc.update("delete from email_verification where user_id = ?", userId);
    }

    private static byte[] hash(String token) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }
}
