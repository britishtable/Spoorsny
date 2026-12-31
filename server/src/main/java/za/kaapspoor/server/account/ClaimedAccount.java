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
 * account are theirs and stay. Its hikes (with their reviews and lines), routes to follow (all with their stored files) and reports,
 * all made before the claim, go too: otherwise the registrant's content would carry the owner's name. These
 * use the account deletion's own paths. So do the tester code they used and their free offline map, which say
 * where and with whom they hike. The registrant's private route notes go with them. The registrant's name and default sharing are replaced too, so the
 * owner's new hikes aren't public because someone else chose that. The caller also ends every session
 * ({@code TokenService.revokeAllForUser}).
 *
 * <p>A real owner who never verified and then resets their password loses the server copy of their hikes
 * and routes as well; their phone keeps its own copies.
 */
@Component
public class ClaimedAccount {

    private final JdbcTemplate jdbc;
    private final AccountDeletionService deletion;
    private final AvatarService avatars;

    public ClaimedAccount(JdbcTemplate jdbc, AccountDeletionService deletion, AvatarService avatars) {
        this.avatars = avatars;
        this.jdbc = jdbc;
        this.deletion = deletion;
    }

    /** @param displayName the name the account carries from now on (the provider's, or a plain one) */
    public void dropWhatOthersCanReach(UUID userId, String displayName) {
        // Locks the row first, as every friends write does, so a write in flight finishes before or after this.
        jdbc.queryForList("select id from app_user where id = ? for no key update", userId);
        jdbc.update("delete from friend_invite where user_id = ?", userId);
        jdbc.update("delete from friendship where ? in (user_a, user_b)", userId);
        jdbc.update("delete from friend_request where ? in (from_user, to_user)", userId);
        jdbc.update("delete from user_block where blocker = ?", userId);
        jdbc.update("update app_user set searchable = false, default_hike_visibility = 'FRIENDS', display_name = ?"
                + " where id = ?", displayName, userId);
        avatars.clear(userId);
        deletion.removeLines(userId);
        deletion.removeHikesAndReports(userId);
        // The registrant's planning notes are a stranger's words in the owner's account: they go as well.
        jdbc.update("delete from route_note where user_id = ?", userId);
        deletion.removeTesterPremium(userId);
    }
}
