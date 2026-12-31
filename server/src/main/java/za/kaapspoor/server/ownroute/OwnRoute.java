package za.kaapspoor.server.ownroute;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import org.hibernate.annotations.Formula;
import za.kaapspoor.server.ownroute.OwnRouteDtos.Source;
import za.kaapspoor.server.ownroute.OwnRouteDtos.OwnRouteWrite;

/**
 * A route to follow: a line of the hiker's that no hike of theirs owns, seen by nobody else. The geography column is
 * not mapped: the service writes it with SQL and reads it back as WKT through the formula.
 */
@Entity
@Table(name = "own_route")
public class OwnRoute {

    @Id
    private UUID id;

    @Column(name = "user_id", nullable = false, updatable = false)
    private UUID userId;

    @Column(nullable = false)
    private String name;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private Source source;

    @Column(name = "added_at", nullable = false)
    private Instant addedAt;

    @Column(name = "distance_m", nullable = false)
    private double distanceM;

    @Column(name = "ascent_m")
    private Integer ascentM;

    /** The app's word for which map terrain the figures were measured on, and how; kept as sent, null when it says nothing. */
    private Integer terrain;

    @Column(columnDefinition = "double precision[]")
    private double[] bbox;

    @Formula("ST_AsText(CAST(line AS geometry))")
    private String lineWkt;

    @Column(name = "file_bytes", nullable = false)
    private long fileBytes;

    @Column(name = "client_updated_at", nullable = false)
    private Instant clientUpdatedAt;

    @Column(name = "deleted_at")
    private Instant deletedAt;

    @Column(nullable = false)
    private long revision;

    @Column(name = "received_at", nullable = false)
    private Instant receivedAt;

    protected OwnRoute() {}

    public OwnRoute(UUID id, UUID userId) {
        this.id = id;
        this.userId = userId;
    }

    public UUID getId() { return id; }
    public UUID getUserId() { return userId; }
    public String getName() { return name; }
    public Source getSource() { return source; }
    public Instant getAddedAt() { return addedAt; }
    public double getDistanceM() { return distanceM; }
    public Integer getAscentM() { return ascentM; }
    public Integer getTerrain() { return terrain; }
    public double[] getBbox() { return bbox; }
    public String getLineWkt() { return lineWkt; }
    public long getFileBytes() { return fileBytes; }
    public Instant getClientUpdatedAt() { return clientUpdatedAt; }
    public long getRevision() { return revision; }

    public boolean isTombstone() { return deletedAt != null; }

    /** Overwrites every client-settable field; the caller has already validated and clamped. */
    void apply(OwnRouteWrite w, long fileBytes, String lineWkt, Instant addedAt, Instant effectiveUpdatedAt,
            long revision, Instant now) {
        this.source = w.source();
        this.addedAt = addedAt;
        this.clientUpdatedAt = effectiveUpdatedAt;
        this.revision = revision;
        this.receivedAt = now;
        if (w.deleted()) {
            scrub(now);
        } else {
            this.name = w.name();
            this.distanceM = w.distanceM();
            this.ascentM = w.ascentM();
            this.terrain = w.terrain();
            this.bbox = w.bbox();
            this.lineWkt = lineWkt;
            this.fileBytes = fileBytes;
        }
    }

    /** Its line and file are a hike's now, and it is deleted. */
    void walked(long revision, Instant now) {
        this.revision = revision;
        this.receivedAt = now;
        scrub(now);
    }

    /** Final and scrubbed: what was named, measured and drawn goes. */
    private void scrub(Instant now) {
        this.deletedAt = now;
        this.name = "";
        this.distanceM = 0;
        this.ascentM = null;
        this.terrain = null;
        this.bbox = null;
        this.lineWkt = null;
        this.fileBytes = 0;
    }
}
