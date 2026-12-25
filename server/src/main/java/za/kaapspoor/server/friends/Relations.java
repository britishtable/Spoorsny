package za.kaapspoor.server.friends;

import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import za.kaapspoor.server.hike.Visibility;

/**
 * The one rule for who may see what between two people. Pairs are ordered in SQL ({@code least} and
 * {@code greatest}), never in Java, because {@link UUID#compareTo} and Postgres order uuids differently.
 */
@Component
public class Relations {

    private final JdbcTemplate jdbc;

    public Relations(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public boolean areFriends(UUID a, UUID b) {
        return exists("select exists (select 1 from friendship"
                + " where user_a = least(?::uuid, ?::uuid) and user_b = greatest(?::uuid, ?::uuid))", a, b, a, b);
    }

    public boolean blockedEitherWay(UUID a, UUID b) {
        return exists("select exists (select 1 from user_block"
                + " where (blocker = ? and blocked = ?) or (blocker = ? and blocked = ?))", a, b, b, a);
    }

    /** viewer may be null (signed out). The one rule from the spec. */
    public boolean canSee(UUID viewer, UUID owner, Visibility visibility, boolean finished) {
        if (viewer != null && viewer.equals(owner)) {
            return true;
        }
        if (!finished) {
            return false;
        }
        if (viewer != null && blockedEitherWay(viewer, owner)) {
            return false;
        }
        return switch (visibility) {
            case PUBLIC -> true;
            case FRIENDS -> viewer != null && areFriends(viewer, owner);
            case PRIVATE -> false;
        };
    }

    /**
     * Locks both app_user rows, lower id first as Postgres orders them. Call first in any write that touches a pair.
     * FOR NO KEY UPDATE is enough to make pair writes take turns, and unlike FOR UPDATE it does not hold up
     * a row that only references the user (the foreign-key check takes KEY SHARE, which it leaves free).
     */
    public void lockPair(UUID a, UUID b) {
        jdbc.queryForList("select id from app_user where id in (?, ?) order by id for no key update", a, b);
    }

    /** Inserts the friendship if absent and deletes requests both ways. Caller holds lockPair. */
    public void befriend(UUID a, UUID b) {
        befriend(a, b, null);
    }

    /** The same, with which of the two had asked: they are told it was accepted. Null when neither did (an invite link). */
    public void befriend(UUID a, UUID b, UUID askedBy) {
        jdbc.update("insert into friendship (user_a, user_b, created_at, asked_by)"
                + " select least(?::uuid, ?::uuid), greatest(?::uuid, ?::uuid), now(), ?::uuid on conflict do nothing",
                a, b, a, b, askedBy);
        jdbc.update("delete from friend_request where (from_user = ? and to_user = ?) or (from_user = ? and to_user = ?)",
                a, b, b, a);
    }

    /** SQL fragment: true when the row's user column is blocked by, or has blocked, the bound viewer. */
    public static String blockedSql(String userColumn) {
        return "exists (select 1 from user_block b where (b.blocker = :me and b.blocked = " + userColumn
                + ") or (b.blocker = " + userColumn + " and b.blocked = :me))";
    }

    /** SQL fragment: true when the row's user column is a friend of the bound viewer. */
    public static String friendsSql(String userColumn) {
        return "exists (select 1 from friendship f where f.user_a = least(:me, " + userColumn + ") and f.user_b = greatest(:me, "
                + userColumn + "))";
    }

    private boolean exists(String sql, Object... args) {
        return Boolean.TRUE.equals(jdbc.queryForObject(sql, Boolean.class, args));
    }
}
