package za.kaapspoor.server.hike;

import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import za.kaapspoor.server.friends.Relations;

/**
 * Who may see a hike, everywhere a hike is shown to someone else: its owner, while it is not deleted;
 * otherwise a signed-in person {@link Relations#canSee} allows, while neither the hike nor its owner is
 * hidden. Nothing is shown to a signed-out viewer.
 */
@Component
public class HikeAccess {

    private final JdbcTemplate jdbc;
    private final Relations relations;

    HikeAccess(JdbcTemplate jdbc, Relations relations) {
        this.jdbc = jdbc;
        this.relations = relations;
    }

    private record Row(UUID owner, Visibility visibility, boolean finished, boolean gone, boolean hidden) {}

    public boolean canView(UUID viewer, UUID hikeId) {
        if (viewer == null || hikeId == null) {
            return false;
        }
        List<Row> rows = jdbc.query("select h.user_id, h.visibility, h.finished_at is not null, h.deleted_at is not null,"
                        + " h.hidden_at is not null or u.hidden_at is not null or u.deleted_at is not null"
                        + " from hike h join app_user u on u.id = h.user_id where h.id = ?",
                (rs, n) -> new Row(rs.getObject(1, UUID.class), Visibility.valueOf(rs.getString(2)), rs.getBoolean(3),
                        rs.getBoolean(4), rs.getBoolean(5)),
                hikeId);
        if (rows.isEmpty() || rows.get(0).gone()) {
            return false;
        }
        Row r = rows.get(0);
        if (viewer.equals(r.owner())) {
            return true;
        }
        return !r.hidden() && relations.canSee(viewer, r.owner(), r.visibility(), r.finished());
    }

    /**
     * SQL for lists, with named parameter :me: true when the row's hike h (and its owner u) may be seen by
     * :me. Friends and Everyone hikes of a friend, or Everyone hikes of anyone. The same rule as
     * {@link #canView}, which a test holds it to.
     */
    public static String visibleSql() {
        return "(cast(:me as uuid) is not null and h.deleted_at is null and (h.user_id = :me or ("
                + "h.finished_at is not null and h.hidden_at is null and u.hidden_at is null and u.deleted_at is null"
                + " and not " + Relations.blockedSql("h.user_id")
                + " and (h.visibility = 'PUBLIC' or (h.visibility = 'FRIENDS' and exists ("
                + "select 1 from friendship f where f.user_a = least(:me, h.user_id) and f.user_b = greatest(:me, h.user_id)))))))";
    }
}
