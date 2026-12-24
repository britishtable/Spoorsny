package za.kaapspoor.server.photo;

import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import za.kaapspoor.server.hike.HikeAccess;
import za.kaapspoor.server.visit.VisitAccess;
import za.kaapspoor.server.visit.VisitProperties;

/**
 * Who may see a photo: its owner, while neither the photo nor what it is on (its hike, or the place it was
 * ticked on by hand) is deleted. Anyone else only while {@code kaapspoor.photos.shared} is on and an admin
 * has not hidden the photo, and then by the rule of what it is on, asked and never copied here:
 *
 * <ul>
 *   <li>on a hike, whoever {@link HikeAccess} lets see the hike;
 *   <li>on a place ticked by hand, whoever {@link VisitAccess} lets see the visit, and nobody while
 *       {@code kaapspoor.visits.shared} is off (until plan 5c).
 * </ul>
 */
@Component
public class PhotoAccess {

    private final JdbcTemplate jdbc;
    private final HikeAccess hikes;
    private final PhotoProperties properties;
    private final VisitAccess visits;
    private final VisitProperties visitProperties;

    PhotoAccess(JdbcTemplate jdbc, HikeAccess hikes, PhotoProperties properties, VisitAccess visits,
            VisitProperties visitProperties) {
        this.jdbc = jdbc;
        this.hikes = hikes;
        this.properties = properties;
        this.visits = visits;
        this.visitProperties = visitProperties;
    }

    /** Exactly one of hike and visit is set (the photo_one_parent check). */
    private record Row(UUID owner, UUID hike, UUID visit, boolean gone, boolean hidden) {}

    public boolean canView(UUID viewer, UUID photoId) {
        if (viewer == null) {
            return false;
        }
        List<Row> rows = jdbc.query("select p.user_id, p.hike_id, p.visit_id, p.deleted_at is not null"
                        + " or h.deleted_at is not null or v.deleted_at is not null, p.hidden_at is not null"
                        + " from photo p left join hike h on h.id = p.hike_id left join visit v on v.id = p.visit_id"
                        + " where p.id = ?",
                (rs, n) -> new Row(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class),
                        rs.getObject(3, UUID.class), rs.getBoolean(4), rs.getBoolean(5)),
                photoId);
        if (rows.isEmpty() || rows.get(0).gone()) {
            return false;
        }
        Row r = rows.get(0);
        if (viewer.equals(r.owner())) {
            return true;
        }
        if (!properties.shared() || r.hidden()) {
            return false;
        }
        return r.hike() != null ? hikes.canView(viewer, r.hike())
                : visitProperties.shared() && visits.canView(viewer, r.visit());
    }

    /** The photo's owner, for building its key. Only call once {@link #canView} said yes. */
    UUID ownerOf(UUID photoId) {
        return jdbc.queryForObject("select user_id from photo where id = ?", UUID.class, photoId);
    }
}
