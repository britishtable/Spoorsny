package za.kaapspoor.server.photo;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import org.hibernate.annotations.Formula;

/**
 * A photo's record, on a hike or on a place ticked by hand. The pin's geography column is not mapped: the service writes it with SQL and reads
 * it back as WKT through the formula.
 */
@Entity
@Table(name = "photo")
public class Photo {

    @Id
    private UUID id;

    @Column(name = "user_id", nullable = false, updatable = false)
    private UUID userId;

    /** The hike it is on, or null for a photo on a place ticked by hand: exactly one of this and visitId. */
    @Column(name = "hike_id", updatable = false)
    private UUID hikeId;

    @Column(name = "visit_id", updatable = false)
    private UUID visitId;

    @Column(nullable = false)
    private String description;

    @Column(name = "taken_at")
    private Instant takenAt;

    @Formula("ST_AsText(CAST(pin AS geometry))")
    private String pinWkt;

    @Column(name = "pin_along_m")
    private Double pinAlongM;

    @Column(nullable = false)
    private int width;

    @Column(nullable = false)
    private int height;

    @Column(name = "full_bytes", nullable = false)
    private long fullBytes;

    @Column(name = "thumb_bytes", nullable = false)
    private long thumbBytes;

    @Column(name = "client_updated_at", nullable = false)
    private Instant clientUpdatedAt;

    @Column(name = "deleted_at")
    private Instant deletedAt;

    @Column(nullable = false)
    private long revision;

    @Column(name = "received_at", nullable = false)
    private Instant receivedAt;

    protected Photo() {}

    public Photo(UUID id, UUID userId, UUID hikeId, UUID visitId) {
        this.id = id;
        this.userId = userId;
        this.hikeId = hikeId;
        this.visitId = visitId;
    }

    public UUID getId() { return id; }
    public UUID getUserId() { return userId; }
    public UUID getHikeId() { return hikeId; }
    public UUID getVisitId() { return visitId; }
    public String getDescription() { return description; }
    public Instant getTakenAt() { return takenAt; }
    public String getPinWkt() { return pinWkt; }
    public Double getPinAlongM() { return pinAlongM; }
    public int getWidth() { return width; }
    public int getHeight() { return height; }
    public long getFullBytes() { return fullBytes; }
    public long getThumbBytes() { return thumbBytes; }
    public Instant getClientUpdatedAt() { return clientUpdatedAt; }
    public long getRevision() { return revision; }

    public boolean isTombstone() { return deletedAt != null; }

    /** A live write; the caller has already validated and clamped. */
    void apply(String description, Instant takenAt, String pinWkt, Double pinAlongM, int width, int height,
            long fullBytes, long thumbBytes, Instant effectiveUpdatedAt, long revision, Instant now) {
        this.description = description;
        this.takenAt = takenAt;
        this.pinWkt = pinWkt;
        this.pinAlongM = pinAlongM;
        this.width = width;
        this.height = height;
        this.fullBytes = fullBytes;
        this.thumbBytes = thumbBytes;
        this.clientUpdatedAt = effectiveUpdatedAt;
        this.revision = revision;
        this.receivedAt = now;
    }

    /** Final and scrubbed: what was said, when and where goes; the files go after commit. */
    void tombstone(Instant effectiveUpdatedAt, long revision, Instant now) {
        this.deletedAt = now;
        this.description = "";
        this.takenAt = null;
        this.pinWkt = null;
        this.pinAlongM = null;
        this.fullBytes = 0;
        this.thumbBytes = 0;
        this.clientUpdatedAt = effectiveUpdatedAt;
        this.revision = revision;
        this.receivedAt = now;
    }
}
