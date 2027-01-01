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
import java.time.temporal.ChronoUnit;
import java.util.Map;
import java.util.UUID;
import org.hibernate.annotations.Formula;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;
import za.kaapspoor.server.hike.HikeDtos.HikePlan;
import za.kaapspoor.server.ownroute.OwnRouteLines;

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

    /** The file of the line's points ({@link za.kaapspoor.server.ownroute.LineFiles}); null when the hike has no line here. */
    @Column(name = "file_id")
    private UUID fileId;

    @Column(name = "file_bytes", nullable = false)
    private long fileBytes;

    /** IMPORTED or RECORDED. */
    @Column(name = "line_source")
    private String lineSource;

    @Column(name = "line_started_at")
    private Instant lineStartedAt;

    @Column(name = "line_ended_at")
    private Instant lineEndedAt;

    @Column(name = "line_bbox", columnDefinition = "double precision[]")
    private double[] lineBbox;

    /** Where on its recording the hike starts and ends; a null one is the recording's own end. The line, the figures, and the start and finish are of this part. It outlives the line. */
    @Column(name = "part_from")
    private Instant partFrom;

    @Column(name = "part_to")
    private Instant partTo;

    /** When the hiker last moved either; null when they never did. */
    @Column(name = "part_moved_at")
    private Instant partMovedAt;

    /** The geography itself is written by the service with SQL, and only when the line changes: a trigger gives it its zones. */
    @Formula("ST_AsText(CAST(line AS geometry))")
    private String lineWkt;

    @Column(name = "distance_m")
    private Double distanceM;

    @Column(name = "ascent_m")
    private Integer ascentM;

    @Column(name = "moving_s")
    private Integer movingS;

    /** What the three above were measured on and how, as the app numbers it. Null is not known: less than any. */
    @Column(name = "figures_mark")
    private Integer figuresMark;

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
    public UUID getFileId() { return fileId; }
    public long getFileBytes() { return fileBytes; }
    public String getLineSource() { return lineSource; }
    public Instant getLineStartedAt() { return lineStartedAt; }
    public Instant getLineEndedAt() { return lineEndedAt; }
    public double[] getLineBbox() { return lineBbox; }
    public Instant getPartFrom() { return partFrom; }
    public Instant getPartTo() { return partTo; }
    public Instant getPartMovedAt() { return partMovedAt; }
    public String getLineWkt() { return lineWkt; }
    public Double getDistanceM() { return distanceM; }
    public Integer getAscentM() { return ascentM; }
    public Integer getMovingS() { return movingS; }
    public Integer getFiguresMark() { return figuresMark; }
    public Instant getClientUpdatedAt() { return clientUpdatedAt; }
    public Instant getDeletedAt() { return deletedAt; }
    public long getRevision() { return revision; }

    public boolean isTombstone() { return deletedAt != null; }

    /**
     * Overwrites every client-settable field but the line and its figures, which have rules of their own
     * ({@link #takeLine}, {@link #removeLine}, {@link #takeFigures}); the caller has already validated and clamped.
     * A write without a title or description empties it. One without hideEnds or a summary
     * keeps the stored one. A write without shareConfirmed is from a build that tells the hiker nobody sees
     * a hike logged by hand: it keeps the stored answer, unless it shares the hike more widely than that
     * answer was given for. A write without routeFirst, from an older build, keeps the stored one.
     * Hidden ends are shown again only by a write that says the hiker chose it: a phone sends its whole copy
     * of a hike before it hears what another phone changed, so false alone may only be out of date. The
     * summary that comes with such a write was made with the ends in it, and is not taken either.
     *
     * A phone that knows of no line, when there is one, cannot have asked its hiker who may see it: it shares the hike with
     * fewer people, but not with more.
     *
     * @param keepsTimes the start and finish stay: the hike's are of a part of its recording that the write does not know of
     */
    void apply(HikeDtos.HikeWrite w, Instant effectiveUpdatedAt, long revision, Instant now, boolean keepsTimes) {
        boolean staysHidden = this.hideEnds && Boolean.FALSE.equals(w.hideEnds())
                && !Boolean.TRUE.equals(w.showEndsChosen());
        this.routeId = w.routeId();
        this.hikedOn = w.date();
        boolean unheard = unheardLine(w);
        if (unheard) {
            // As it is stored.
        } else if (w.shareConfirmed() != null) {
            this.shareConfirmed = w.shareConfirmed();
        } else if (this.visibility == null || w.visibility().compareTo(this.visibility) > 0) {
            this.shareConfirmed = false;
        }
        if (w.routeFirst() != null) {
            this.routeFirst = w.routeFirst();
        }
        if (!unheard || w.visibility().compareTo(this.visibility) < 0) {
            this.visibility = w.visibility();
        }
        this.notesVisibility = Visibility.PRIVATE;
        // Off unless the hiker turns it on. A write that does not say keeps what is stored: false in a new hike.
        this.hideEnds = w.hideEnds() == null || staysHidden ? this.hideEnds : w.hideEnds();
        if (!keepsTimes) {
            takeTimes(w);
        }
        this.clientUpdatedAt = effectiveUpdatedAt;
        received(revision, now);
        if (w.deleted()) {
            scrub(now);
        } else {
            this.notes = w.notes();
            this.title = w.title() == null ? "" : w.title();
            this.description = w.description() == null ? "" : w.description();
            this.plan = w.plan();
            if (w.summary() != null && !staysHidden) {
                this.summary = w.summary();
            }
            HikeDtos.Review r = w.review();
            this.review = r == null ? null : new HikeReview(r.difficulty(), r.enjoyment(), r.safety(),
                    r.safetyNote(), r.navigation(), r.water(), r.note());
        }
    }

    /** The hike has a line that the phone this comes from has not heard of. */
    boolean unheardLine(HikeDtos.HikeWrite w) {
        return fileId != null && Boolean.TRUE.equals(w.knowsNoLine());
    }

    /** Changed: its owner's devices are to be sent it. */
    void received(long revision, Instant now) {
        this.revision = revision;
        this.receivedAt = now;
    }

    /** Final: only the route and visibility stay; what was written, when it was hiked, the line and its figures go. */
    void scrub(Instant now) {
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
        removeLine();
        this.partFrom = null;
        this.partTo = null;
        this.partMovedAt = null;
        this.distanceM = null;
        this.ascentM = null;
        this.movingS = null;
    }

    void takeTimes(HikeDtos.HikeWrite w) {
        this.startedAt = w.startedAt();
        this.finishedAt = w.finishedAt();
    }

    /** @param movedAt when its part was last moved, no later than now; null when the line has none */
    void takeLine(HikeDtos.HikeLineWrite line, String wkt, long fileBytes, Instant movedAt) {
        this.fileId = line.fileId();
        this.fileBytes = fileBytes;
        this.lineSource = line.source();
        this.lineStartedAt = ms(line.startedAt());
        this.lineEndedAt = ms(line.endedAt());
        takePart(line.part(), movedAt);
        this.lineBbox = line.bbox() == null ? null : OwnRouteLines.fromList(line.bbox());
        this.lineWkt = wkt;
    }

    /** Without its line, only when the line is another hike's by now. */
    void takePart(HikeDtos.LinePart part, Instant movedAt) {
        this.partFrom = part == null ? null : ms(part.from());
        this.partTo = part == null ? null : ms(part.to());
        this.partMovedAt = movedAt;
    }

    /** Changed by a write of another hike: later than it was, and by no more, so an edit of this one still waiting on a phone is not older. */
    void touched(Instant now) {
        Instant next = ms(clientUpdatedAt).plusMillis(1);
        this.clientUpdatedAt = next.isAfter(now) ? clientUpdatedAt : next;
    }

    /** As the app keeps times, and as a line's are compared with its part's. */
    static Instant ms(Instant t) {
        return t == null ? null : t.truncatedTo(ChronoUnit.MILLIS);
    }

    /**
     * The figures stay, for the hike's page to show, with no mark: they are no better than those of any line it gets. So
     * does the part: the start, finish and figures are of it still, and an app that knows nothing of it must not put the
     * whole recording's in their place.
     */
    void removeLine() {
        this.fileId = null;
        this.fileBytes = 0;
        this.lineSource = null;
        this.lineStartedAt = null;
        this.lineEndedAt = null;
        this.lineBbox = null;
        this.lineWkt = null;
        this.figuresMark = null;
    }

    void hideEnds() {
        this.hideEnds = true;
    }

    /** All four together: they are one measurement. A mark of no figures says nothing. */
    void takeFigures(HikeDtos.HikeWrite w) {
        this.distanceM = w.distanceM();
        this.ascentM = w.ascentM();
        this.movingS = w.movingS();
        this.figuresMark = w.distanceM() == null && w.ascentM() == null && w.movingS() == null ? null : w.figuresMark();
    }
}
