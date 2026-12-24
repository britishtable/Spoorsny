package za.kaapspoor.server.visit;

import java.util.List;
import java.util.UUID;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import za.kaapspoor.server.friends.Relations;
import za.kaapspoor.server.hike.HiddenEnds;
import za.kaapspoor.server.hike.Visibility;

/**
 * Who may see a visit. Its owner, always, while it is not deleted. With {@code kaapspoor.visits.shared} on
 * (plan 5c), also whoever {@link Relations#canSee} allows: by the hike's visibility and finished state for a
 * visit a hike ticked, read from the hike each time, and by the visit's own visibility for one ticked by
 * hand. Never when the visit, its hike or its owner is hidden or deleted, and never when a hike's visit
 * falls inside the hike's hidden zones: ticking a hut beside your front door must not undo hiding the ends.
 *
 * <p>Whoever uses this answers "not allowed" with 404, never 403.
 */
@Component
@EnableConfigurationProperties(VisitProperties.class)
public class VisitAccess {

    /**
     * True when the visit's hike hides its ends and the landmark is not shown to lie outside them, which
     * needs the hike's own live track and both its zones. Aliases v and h.
     */
    private static final String IN_HIDDEN_END = "(v.hike_id is not null and h.hide_ends and not exists ("
            + "select 1 from track t join landmark l on l.id = v.landmark_id"
            + " where t.id = h.track_id and t.user_id = h.user_id and t.deleted_at is null and "
            + HiddenEnds.outsideSql("l.location", "t") + "))";

    /** True when the visit, its hike or its owner is deleted. Aliases v, h and u. */
    private static final String GONE = "(v.deleted_at is not null or u.deleted_at is not null"
            + " or (v.hike_id is not null and h.deleted_at is not null))";

    /** True when the visit, its hike or its owner has been hidden by a moderator. Aliases v, h and u. */
    private static final String HIDDEN = "(v.hidden_at is not null or u.hidden_at is not null"
            + " or (v.hike_id is not null and h.hidden_at is not null))";

    private final JdbcTemplate jdbc;
    private final Relations relations;
    private final VisitProperties properties;

    VisitAccess(JdbcTemplate jdbc, Relations relations, VisitProperties properties) {
        this.jdbc = jdbc;
        this.relations = relations;
        this.properties = properties;
    }

    private record Row(UUID owner, Visibility visibility, boolean finished, boolean gone, boolean hidden,
            boolean inHiddenEnd) {}

    public boolean canView(UUID viewer, UUID visitId) {
        List<Row> rows = jdbc.query("select v.user_id, coalesce(h.visibility, v.visibility),"
                        + " v.hike_id is null or h.finished_at is not null, " + GONE + ", " + HIDDEN + ", "
                        + IN_HIDDEN_END
                        + " from visit v join app_user u on u.id = v.user_id left join hike h on h.id = v.hike_id"
                        + " where v.id = ?",
                (rs, n) -> new Row(rs.getObject(1, UUID.class), Visibility.valueOf(rs.getString(2)), rs.getBoolean(3),
                        rs.getBoolean(4), rs.getBoolean(5), rs.getBoolean(6)),
                visitId);
        if (rows.isEmpty()) {
            return false;
        }
        Row r = rows.get(0);
        if (r.gone()) {
            return false;
        }
        if (viewer != null && viewer.equals(r.owner())) {
            return true;
        }
        return properties.shared() && !r.hidden() && !r.inHiddenEnd()
                && relations.canSee(viewer, r.owner(), r.visibility(), r.finished());
    }

    /**
     * The same rule as a SQL condition for lists, with the viewer bound as {@code :me}. The query must name
     * the visit {@code v}, its owner's app_user row {@code u}, and left-join its hike as {@code h}. It
     * ignores the {@code kaapspoor.visits.shared} switch: use {@link #listSql()} unless the switch has
     * already been checked.
     */
    public static String visibleSql() {
        String friends = "exists (select 1 from friendship f where f.user_a = least(v.user_id, :me)"
                + " and f.user_b = greatest(v.user_id, :me))";
        return "(not " + GONE + " and (v.user_id = :me or ("
                + "not " + HIDDEN
                + " and (v.hike_id is null or h.finished_at is not null)"
                + " and not " + Relations.blockedSql("v.user_id")
                + " and case coalesce(h.visibility, v.visibility) when 'PUBLIC' then true"
                + " when 'FRIENDS' then " + friends + " else false end"
                + " and not " + IN_HIDDEN_END + ")))";
    }

    /** {@link #visibleSql()} while visits are shared; until then, the viewer's own live visits only. */
    public String listSql() {
        return properties.shared() ? visibleSql() : "(not " + GONE + " and v.user_id = :me)";
    }
}
