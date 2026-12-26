package za.kaapspoor.server.social;

import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.account.Verification;
import za.kaapspoor.server.friends.Relations;
import za.kaapspoor.server.hike.HikeAccess;
import za.kaapspoor.server.social.SocialDtos.TargetType;
import za.kaapspoor.server.web.BadRequestException;

/**
 * Who may read what was said on a hike, and add to it: a verified account that may see the hike
 * ({@link HikeAccess}), which must be walked and done with, and is its owner or the owner's friend. Whoever may not see the
 * hike gets the answer an unknown hike gets. Someone else who may see it (it is shared with Everyone) gets one
 * answer whether anything was said or not.
 */
@Component
public class SocialAccess {

    static final String NOT_FOUND = "We couldn't find that hike.";
    static final String ONLY_FRIENDS = "Only friends can do that.";

    private final JdbcTemplate jdbc;
    private final HikeAccess hikes;
    private final Relations relations;
    private final Verification verification;

    SocialAccess(JdbcTemplate jdbc, HikeAccess hikes, Relations relations, Verification verification) {
        this.jdbc = jdbc;
        this.hikes = hikes;
        this.relations = relations;
        this.verification = verification;
    }

    /** What is being talked about, and whose it is. */
    public record Target(TargetType type, UUID id, UUID owner) {}

    /** 401 for an account that is gone, 403 for one not verified: asked before anything about a hike is. */
    void requireMember(UUID me) {
        Integer n = jdbc.queryForObject(
                "select count(*) from app_user where id = ? and deleted_at is null", Integer.class, me);
        if (n == null || n == 0) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        verification.require(me);
    }

    Target requireReadable(UUID me, TargetType type, UUID id) {
        requireMember(me);
        if (type != TargetType.HIKE) {
            throw new BadRequestException("That can't be done yet.");
        }
        // A hike its reader reported is closed to them, as it is when they open it.
        List<UUID> owner = jdbc.queryForList("select h.user_id from hike h where h.id = ? and " + HikeAccess.doneSql()
                + " and not exists (select 1 from content_report cr where cr.reporter_id = ?"
                + " and cr.target_type = 'HIKE' and cr.target_id = h.id)", UUID.class, id, me);
        if (owner.isEmpty() || !hikes.canView(me, id)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, NOT_FOUND);
        }
        return new Target(type, id, owner.get(0));
    }

    /** Whether they may read what was said on it. An account that is gone or not verified can read nothing. */
    boolean canRead(UUID me, TargetType type, UUID id) {
        try {
            requireFriendOrOwner(me, requireReadable(me, type, id));
            return true;
        } catch (ResponseStatusException e) {
            return false;
        }
    }

    /**
     * {@link #requireReadable} for a write. It holds the lock that blocks, friendships, both accounts' deletion and
     * the owner's edits of the hike take, and asks again once it has it: so nothing is stored after any of them.
     * Writes on one person's hikes take turns, which is what holds the limit on comments.
     */
    Target lockReadable(UUID me, TargetType type, UUID id) {
        Target seen = requireReadable(me, type, id);
        relations.lockPair(me, seen.owner());
        return requireReadable(me, type, id);
    }

    void requireFriendOrOwner(UUID me, Target t) {
        if (!me.equals(t.owner()) && !relations.areFriends(me, t.owner())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, ONLY_FRIENDS);
        }
    }
}
