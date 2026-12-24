package za.kaapspoor.server.social;

import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import za.kaapspoor.server.social.SocialDtos.TargetType;

/** Removes what was said, for good, with what it was said on or who said it. Each runs in its caller's transaction. */
@Component
public class SocialCleanup {

    private static final String[] TABLES = {"reaction", "comment"};

    private final JdbcTemplate jdbc;

    SocialCleanup(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** What each of the two said on the other's hikes. On anyone else's hikes it stays. */
    public void betweenBlocked(UUID a, UUID b) {
        for (String table : TABLES) {
            jdbc.update("delete from " + table + " where (user_id = ? and target_user_id = ?)"
                    + " or (user_id = ? and target_user_id = ?)", a, b, b, a);
        }
    }

    public void ofTarget(TargetType type, UUID id) {
        for (String table : TABLES) {
            jdbc.update("delete from " + table + " where target_type = ? and target_id = ?", type.name(), id);
        }
    }

    /** Everything the user said, everything said on what is theirs, and the copies in reports they made or that are about them. */
    public void ofUser(UUID userId) {
        for (String table : TABLES) {
            jdbc.update("delete from " + table + " where user_id = ? or target_user_id = ?", userId, userId);
        }
        // Last: a report being made holds the comment, so its copy is in by now.
        jdbc.update("update content_report set reported_text = null where (reporter_id = ? or target_user_id = ?)"
                + " and reported_text is not null", userId, userId);
    }
}
