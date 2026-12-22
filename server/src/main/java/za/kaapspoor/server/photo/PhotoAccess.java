package za.kaapspoor.server.photo;

import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import za.kaapspoor.server.friends.Relations;
import za.kaapspoor.server.hike.Visibility;

/**
 * Who may see a photo: its owner, while neither the photo nor its hike is deleted. With
 * {@code kaapspoor.photos.shared} on (plan 5), also whoever may see its hike, while the hike (or its
 * owner's account) isn't hidden.
 */
@Component
public class PhotoAccess {

    private final JdbcTemplate jdbc;
    private final Relations relations;
    private final PhotoProperties properties;

    PhotoAccess(JdbcTemplate jdbc, Relations relations, PhotoProperties properties) {
        this.jdbc = jdbc;
        this.relations = relations;
        this.properties = properties;
    }

    private record Row(UUID owner, Visibility visibility, boolean finished, boolean gone, boolean hidden) {}

    public boolean canView(UUID viewer, UUID photoId) {
        List<Row> rows = jdbc.query("select p.user_id, h.visibility, h.finished_at is not null,"
                        + " p.deleted_at is not null or h.deleted_at is not null,"
                        + " h.hidden_at is not null or u.hidden_at is not null"
                        + " from photo p join hike h on h.id = p.hike_id join app_user u on u.id = p.user_id"
                        + " where p.id = ?",
                (rs, n) -> new Row(rs.getObject(1, UUID.class), Visibility.valueOf(rs.getString(2)), rs.getBoolean(3),
                        rs.getBoolean(4), rs.getBoolean(5)),
                photoId);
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
        return properties.shared() && !r.hidden() && relations.canSee(viewer, r.owner(), r.visibility(), r.finished());
    }

    /** The photo's owner, for building its key. Only call once {@link #canView} said yes. */
    UUID ownerOf(UUID photoId) {
        return jdbc.queryForObject("select user_id from photo where id = ?", UUID.class, photoId);
    }
}
