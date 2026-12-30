package za.kaapspoor.server.track;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import org.hibernate.annotations.Formula;
import za.kaapspoor.server.track.TrackDtos.Source;
import za.kaapspoor.server.track.TrackDtos.TrackWrite;

/**
 * A track's record. The geography column is not mapped: the service writes it with SQL and reads it
 * back as WKT through the formula.
 */
@Entity
@Table(name = "track")
public class Track {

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

    @Column(name = "started_at")
    private Instant startedAt;

    @Column(name = "ended_at")
    private Instant endedAt;

    @Column(name = "distance_m", nullable = false)
    private double distanceM;

    @Column(name = "ascent_m")
    private Integer ascentM;

    @Column(name = "moving_s")
    private Integer movingS;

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

    protected Track() {}

    public Track(UUID id, UUID userId) {
        this.id = id;
        this.userId = userId;
    }

    public UUID getId() { return id; }
    public UUID getUserId() { return userId; }
    public String getName() { return name; }
    public Source getSource() { return source; }
    public Instant getAddedAt() { return addedAt; }
    public Instant getStartedAt() { return startedAt; }
    public Instant getEndedAt() { return endedAt; }
    public double getDistanceM() { return distanceM; }
    public Integer getAscentM() { return ascentM; }
    public Integer getMovingS() { return movingS; }
    public Integer getTerrain() { return terrain; }
    public double[] getBbox() { return bbox; }
    public String getLineWkt() { return lineWkt; }
    public long getFileBytes() { return fileBytes; }
    public Instant getClientUpdatedAt() { return clientUpdatedAt; }
    public long getRevision() { return revision; }

    public boolean isTombstone() { return deletedAt != null; }

    /** Overwrites every client-settable field; the caller has already validated and clamped. */
    void apply(TrackWrite w, long fileBytes, String lineWkt, Instant addedAt, Instant effectiveUpdatedAt,
            long revision, Instant now) {
        this.source = w.source();
        this.addedAt = addedAt;
        this.clientUpdatedAt = effectiveUpdatedAt;
        this.revision = revision;
        this.receivedAt = now;
        if (w.deleted()) {
            // Final and scrubbed: what was named, measured and drawn goes; the file goes after commit.
            this.deletedAt = now;
            this.name = "";
            this.startedAt = null;
            this.endedAt = null;
            this.distanceM = 0;
            this.ascentM = null;
            this.movingS = null;
            this.terrain = null;
            this.bbox = null;
            this.lineWkt = null;
            this.fileBytes = 0;
        } else {
            this.name = w.name();
            this.startedAt = w.startedAt();
            this.endedAt = w.endedAt();
            this.distanceM = w.distanceM();
            this.ascentM = w.ascentM();
            this.movingS = w.movingS();
            this.terrain = w.terrain();
            this.bbox = w.bbox();
            this.lineWkt = lineWkt;
            this.fileBytes = fileBytes;
        }
    }
}
