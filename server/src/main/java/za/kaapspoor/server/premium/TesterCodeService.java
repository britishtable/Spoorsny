package za.kaapspoor.server.premium;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.premium.PremiumDtos.GrantReason;
import za.kaapspoor.server.premium.PremiumDtos.PremiumResponse;
import za.kaapspoor.server.premium.PremiumDtos.TesterCode;
import za.kaapspoor.server.premium.PremiumDtos.TesterCodeWrite;
import za.kaapspoor.server.web.BadRequestException;

/**
 * Tester codes: the owner makes one for a club, and each account that uses it becomes a closed tester with
 * premium until the code's date. Codes are kept readable, since the owner has to read them back to send
 * them; each has a cap and an expiry. Every way a code can fail answers the same 404, so codes cannot be probed.
 */
@Service
public class TesterCodeService {

    static final String GONE = "That code isn't valid any more.";
    /** No 0, O, 1, I or L: a code is read aloud and typed by hand. */
    static final String ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    static final int LENGTH = 10;
    static final int MAX_USES = 500;
    static final int MAX_LABEL = 60;
    private static final Pattern SHAPE = Pattern.compile("[A-Z0-9]{6,20}");

    private final JdbcTemplate jdbc;
    private final GrantService grants;
    private final PremiumService premium;
    private final Clock clock;
    private final SecureRandom random = new SecureRandom();

    TesterCodeService(JdbcTemplate jdbc, GrantService grants, PremiumService premium, Clock clock) {
        this.jdbc = jdbc;
        this.grants = grants;
        this.premium = premium;
        this.clock = clock;
    }

    @Transactional
    public TesterCode make(TesterCodeWrite w, UUID by) {
        String label = w == null || w.label() == null ? "" : w.label().strip();
        if (label.isEmpty() || label.length() > MAX_LABEL) {
            throw new BadRequestException("Give the code a label of up to " + MAX_LABEL + " characters.");
        }
        if (w.maxUses() == null || w.maxUses() < 1 || w.maxUses() > MAX_USES) {
            throw new BadRequestException("A code is for 1 to " + MAX_USES + " people.");
        }
        Instant now = clock.instant();
        if (w.expiresAt() == null || w.grantEndsAt() == null
                || !w.expiresAt().isAfter(now) || !w.grantEndsAt().isAfter(now)) {
            throw new BadRequestException("Both dates have to be in the future.");
        }
        for (int attempt = 0; ; attempt++) {
            String code = newCode();
            // A clash is next to impossible; "do nothing" keeps the transaction usable for another go if it happens.
            int made = jdbc.update("insert into tester_code (code, label, max_uses, expires_at, grant_ends_at, created_by,"
                            + " created_at) values (?, ?, ?, ?, ?, ?, ?) on conflict (code) do nothing",
                    code, label, w.maxUses(), at(w.expiresAt()), at(w.grantEndsAt()), by, at(now));
            if (made == 1) {
                return new TesterCode(code, label, w.maxUses(), 0, w.expiresAt(), w.grantEndsAt());
            }
            if (attempt >= 5) {
                throw new DuplicateKeyException("Could not make a tester code that is not already taken");
            }
        }
    }

    String newCode() {
        StringBuilder code = new StringBuilder(LENGTH);
        for (int i = 0; i < LENGTH; i++) {
            code.append(ALPHABET.charAt(random.nextInt(ALPHABET.length())));
        }
        return code.toString();
    }

    @Transactional(readOnly = true)
    public List<TesterCode> list() {
        return jdbc.query("select c.code, c.label, c.max_uses, c.expires_at, c.grant_ends_at,"
                        + " (select count(*) from tester_code_use u where u.code = c.code) as used"
                        + " from tester_code c order by c.created_at desc, c.code",
                (rs, i) -> new TesterCode(rs.getString("code"), rs.getString("label"), rs.getInt("max_uses"),
                        rs.getInt("used"), rs.getObject("expires_at", OffsetDateTime.class).toInstant(),
                        rs.getObject("grant_ends_at", OffsetDateTime.class).toInstant()));
    }

    /** Stops new uses now. 404 for a code that was never made. */
    @Transactional
    public void close(String code) {
        OffsetDateTime now = at(clock.instant());
        int found = jdbc.update("update tester_code set expires_at = least(expires_at, ?) where code = ?", now, code);
        if (found == 0) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "We couldn't find that.");
        }
    }

    /**
     * Makes the account a closed tester, with premium to the code's date. Using the same code again changes
     * nothing. An unknown, expired or full code is 404, as is any code while premium is OFF.
     *
     * @param typed the code as the person has it: any case, with or without spaces and hyphens
     */
    @Transactional
    public PremiumResponse use(UUID userId, String typed) {
        String code = typed == null ? "" : typed.replaceAll("[\\s-]", "").toUpperCase(Locale.ROOT);
        if (premium.mode() == PremiumMode.OFF || !SHAPE.matcher(code).matches()) {
            throw gone();
        }
        // The lock holds the cap: uses of one code are counted and added one at a time.
        List<Map<String, Object>> found = jdbc.queryForList(
                "select label, max_uses, expires_at, grant_ends_at from tester_code where code = ? for update", code);
        if (found.isEmpty()) {
            throw gone();
        }
        Map<String, Object> row = found.get(0);
        boolean usedAlready = Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists (select 1 from tester_code_use where code = ? and user_id = ?)", Boolean.class, code, userId));
        if (!usedAlready) {
            Instant now = clock.instant();
            Integer used = jdbc.queryForObject("select count(*) from tester_code_use where code = ?", Integer.class, code);
            if (!instant(row.get("expires_at")).isAfter(now) || used == null || used >= (Integer) row.get("max_uses")) {
                throw gone();
            }
            // The mark first: it fails for an account that is deleted or was never there.
            if (jdbc.update("update app_user set founding_tester = true where id = ? and deleted_at is null", userId) == 0) {
                throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
            }
            jdbc.update("insert into tester_code_use (code, user_id, used_at) values (?, ?, ?)", code, userId, at(now));
            grants.grant(userId, GrantReason.TESTER, instant(row.get("grant_ends_at")),
                    "Tester code " + code + " (" + row.get("label") + ")", null);
        }
        return premium.answer(userId).orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED));
    }

    private static ResponseStatusException gone() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, GONE);
    }

    private static OffsetDateTime at(Instant t) {
        return t.atOffset(ZoneOffset.UTC);
    }

    private static Instant instant(Object column) {
        return column instanceof OffsetDateTime o ? o.toInstant() : ((java.sql.Timestamp) column).toInstant();
    }
}
