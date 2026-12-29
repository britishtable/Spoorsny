package za.kaapspoor.server.hike;

import jakarta.persistence.Column;
import jakarta.persistence.Embedded;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Map;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;
import za.kaapspoor.server.hike.HikeDtos.HikePlan;

@Entity
@Table(name = "hike")
public class Hike {

    @Id
    private UUID id;

    @Column(name = "user_id", nullable = false, updatable = false)
    private UUID userId;

    @Column(name = "route_id")
    private String routeId;

    @Column(nullable = false)
    private String title;

    @Column(nullable = false)
    private String description;

    @Column(name = "hide_ends", nullable = false)
    private boolean hideEnds;

    @Column(name = "track_id")
    private UUID trackId;

    @Column(name = "hiked_on")
    private LocalDate hikedOn;

    @Column(nullable = false)
    private String notes;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private Visibility visibility;

    @Enumerated(EnumType.STRING)
    @Column(name = "notes_visibility", nullable = false)
    private Visibility notesVisibility;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "jsonb")
    private HikePlan plan;

    /** Opaque: the app owns its shape. */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "jsonb")
    private Map<String, Object> summary;

    @Embedded
    private HikeReview review;

    @Column(name = "started_at")
    private Instant startedAt;

    @Column(name = "finished_at")
    private Instant finishedAt;

    /** The owner chose who sees this hike knowing that one logged by hand is shown (see {@link HikeAccess#shownSql}). */
    @Column(name = "share_confirmed", nullable = false)
    private boolean shareConfirmed;

    /** "Show the route first": the hike's map picture leads its photos. */
    @Column(name = "route_first", nullable = false)
    private boolean routeFirst;

    @Column(name = "client_updated_at", nullable = false)
    private Instant clientUpdatedAt;

    @Column(name = "deleted_at")
    private Instant deletedAt;

    @Column(nullable = false)
    private long revision;

    @Column(name = "received_at", nullable = false)
    private Instant receivedAt;

    protected Hike() {}

    public Hike(UUID id, UUID userId) {
        this.id = id;
        this.userId = userId;
    }

    public UUID getId() { return id; }
    public UUID getUserId() { return userId; }
    public String getRouteId() { return routeId; }
    public String getTitle() { return title; }
    public String getDescription() { return description; }
    public boolean isHideEnds() { return hideEnds; }
    public UUID getTrackId() { return trackId; }
    public LocalDate getHikedOn() { return hikedOn; }
    public String getNotes() { return notes; }
    public Visibility getVisibility() { return visibility; }
    public Visibility getNotesVisibility() { return notesVisibility; }
    public HikePlan getPlan() { return plan; }
    public Map<String, Object> getSummary() { return summary; }
    public HikeReview getReview() { return review; }
    public Instant getStartedAt() { return startedAt; }
    public Instant getFinishedAt() { return finishedAt; }
    public boolean isShareConfirmed() { return shareConfirmed; }
    public boolean isRouteFirst() { return routeFirst; }
    public Instant getClientUpdatedAt() { return clientUpdatedAt; }
    public Instant getDeletedAt() { return deletedAt; }
    public long getRevision() { return revision; }

    public boolean isTombstone() { return deletedAt != null; }

    /**
     * Overwrites every client-settable field; the caller has already validated and clamped.
     * A build from before titles and tracks sends none of title, description and hideEnds (newer
     * builds always send title and hideEnds): its write keeps the stored title, description,
     * hideEnds and trackId rather than wiping them. A write without a summary, from any build,
     * keeps the stored one. A write without shareConfirmed is from a build that tells the hiker nobody sees
     * a hike logged by hand: it keeps the stored answer, unless it shares the hike more widely than that
     * answer was given for. A write without routeFirst, from an older build, keeps the stored one.
     * Hidden ends are shown again only by a write that says the hiker chose it: a phone sends its whole copy
     * of a hike before it hears what another phone changed, so false alone may only be out of date. The
     * summary that comes with such a write was made with the ends in it, and is not taken either.
     */
    void apply(HikeDtos.HikeWrite w, Instant effectiveUpdatedAt, long revision, Instant now) {
        boolean oldClient = w.title() == null && w.description() == null && w.hideEnds() == null;
        boolean keepNewFields = oldClient && this.title != null;
        boolean staysHidden = this.hideEnds && Boolean.FALSE.equals(w.hideEnds())
                && !Boolean.TRUE.equals(w.showEndsChosen());
        this.routeId = w.routeId();
        this.hikedOn = w.date();
        if (w.shareConfirmed() != null) {
            this.shareConfirmed = w.shareConfirmed();
        } else if (this.visibility == null || w.visibility().compareTo(this.visibility) > 0) {
            this.shareConfirmed = false;
        }
        if (w.routeFirst() != null) {
            this.routeFirst = w.routeFirst();
        }
        this.visibility = w.visibility();
        this.notesVisibility = Visibility.PRIVATE;
        if (!keepNewFields) {
            // Off unless the hiker turns it on. A write that does not say keeps what is stored: false in a new hike.
            this.hideEnds = w.hideEnds() == null || staysHidden ? this.hideEnds : w.hideEnds();
            this.trackId = w.trackId();
        }
        this.startedAt = w.startedAt();
        this.finishedAt = w.finishedAt();
        this.clientUpdatedAt = effectiveUpdatedAt;
        this.revision = revision;
        this.receivedAt = now;
        if (w.deleted()) {
            // Final and scrubbed: only the route, the track link and visibility stay; what was
            // written and when it was hiked go.
            this.deletedAt = now;
            this.hikedOn = null;
            this.startedAt = null;
            this.finishedAt = null;
            this.notes = "";
            this.title = "";
            this.description = "";
            this.plan = null;
            this.summary = null;
            this.routeFirst = false;
            this.review = null;
        } else {
            this.notes = w.notes();
            if (!keepNewFields) {
                this.title = w.title() == null ? "" : w.title();
                this.description = w.description() == null ? "" : w.description();
            }
            this.plan = w.plan();
            if (w.summary() != null && !staysHidden) {
                this.summary = w.summary();
            }
            HikeDtos.Review r = w.review();
            this.review = r == null ? null : new HikeReview(r.difficulty(), r.enjoyment(), r.safety(),
                    r.safetyNote(), r.navigation(), r.water(), r.note());
        }
    }
}
