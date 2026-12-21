package za.kaapspoor.server.account;

import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * An account whose email was never proven has just been taken over by the person who proves it (a password
 * reset, or a first Google or Apple sign-in with that address). Whoever registered it may have been someone
 * else, preparing it in advance: so everything that reaches other people is dropped, as the friends design
 * requires that nobody becomes a friend without saying yes. Friendships, requests either way, blocks the
 * account made and its invite links go, and name search is switched off again. Blocks others made of this
 * account are theirs and stay. The caller also ends every session ({@code TokenService.revokeAllForUser}).
 */
@Component
public class ClaimedAccount {

    private final JdbcTemplate jdbc;

    public ClaimedAccount(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public void dropWhatOthersCanReach(UUID userId) {
        // Locks the row first, as every friends write does, so a write in flight finishes before or after this.
        jdbc.queryForList("select id from app_user where id = ? for no key update", userId);
        jdbc.update("delete from friend_invite where user_id = ?", userId);
        jdbc.update("delete from friendship where ? in (user_a, user_b)", userId);
        jdbc.update("delete from friend_request where ? in (from_user, to_user)", userId);
        jdbc.update("delete from user_block where blocker = ?", userId);
        jdbc.update("update app_user set searchable = false where id = ?", userId);
    }
}
