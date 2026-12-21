package za.kaapspoor.server.account;

import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/**
 * Whether an account has proven it belongs to the person using it: its email address was confirmed (by
 * the emailed link, a completed password reset, or a provider that vouched for it), or it signs in with
 * Google or Apple, whose account is the proof. Until then it can sign in and keep its own hikes, but
 * cannot reach other people (friends, invites, search, public reviews and reports) or upload files.
 * Without this, anyone could register someone else's address first and hand them a prepared account.
 */
@Component
public class Verification {

    public static final String NOT_VERIFIED =
            "Verify your email address first: open the link we emailed you, or ask for a new one on the Account page.";

    private final JdbcTemplate jdbc;

    public Verification(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** A SQL condition, true when the app_user row under {@code alias} is verified. */
    public static String sql(String alias) {
        return "(" + alias + ".email_verified or exists (select 1 from identity vi where vi.user_id = " + alias + ".id))";
    }

    public boolean isVerified(UUID userId) {
        return Boolean.TRUE.equals(jdbc.query("select " + sql("u") + " from app_user u where u.id = ?",
                (rs, n) -> rs.getBoolean(1), userId).stream().findFirst().orElse(false));
    }

    /** A 403 that tells the person what to do, unless the account is verified. */
    public void require(UUID userId) {
        if (!isVerified(userId)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, NOT_VERIFIED);
        }
    }
}
