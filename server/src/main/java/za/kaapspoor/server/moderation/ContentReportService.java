package za.kaapspoor.server.moderation;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.account.AccountDeletionService;
import za.kaapspoor.server.account.AvatarService;
import za.kaapspoor.server.hike.HikeAccess;
import za.kaapspoor.server.mail.Mailer;
import za.kaapspoor.server.moderation.ModerationDtos.AdminReport;
import za.kaapspoor.server.moderation.ModerationDtos.ContentReportWrite;
import za.kaapspoor.server.moderation.ModerationDtos.Reason;
import za.kaapspoor.server.moderation.ModerationDtos.Resolution;
import za.kaapspoor.server.moderation.ModerationDtos.TargetType;
import za.kaapspoor.server.photo.PhotoAccess;
import za.kaapspoor.server.photo.PhotoService;
import za.kaapspoor.server.social.CommentService;
import za.kaapspoor.server.web.BadRequestException;

/**
 * People report a person, a review, a hike, a photo or a comment; each new report is emailed to the developer and
 * listed for the admin, who can hide the reported thing. A report changes nothing for anyone else until the
 * admin acts. A reported comment is copied into its report as it was, since its author can still change or delete
 * it; the copy goes when the report is closed, and with either account. Only what the reporter may see can be reported: anything else answers as if it did not exist.
 */
@Service
public class ContentReportService {

    static final String NOT_FOUND = "We couldn't find that.";
    static final String NOT_YET = "That can't be reported yet.";
    static final String TOO_MANY = "You've sent a lot of reports today. Try again tomorrow.";
    static final int MAX_PER_DAY = 20;
    static final int MAX_LISTED = 200;

    private static final Logger log = LoggerFactory.getLogger(ContentReportService.class);

    /** A hike that carries any review answer: the same test the public review query makes. */
    private static final String REVIEWED = "(h.review_difficulty is not null or h.review_enjoyment is not null"
            + " or h.review_safety is not null or h.review_navigation is not null"
            + " or h.review_water is not null or h.review_note is not null)";

    private final JdbcTemplate jdbc;
    private final Mailer mailer;
    private final Clock clock;
    private final String reportTo;
    private final HikeAccess hikes;
    private final PhotoAccess photos;
    private final PhotoService photoFiles;
    private final CommentService comments;
    private final AvatarService avatars;

    ContentReportService(JdbcTemplate jdbc, Mailer mailer, Clock clock, HikeAccess hikes, PhotoAccess photos,
            PhotoService photoFiles, CommentService comments, AvatarService avatars,
            @Value("${kaapspoor.moderation.report-to}") String reportTo) {
        this.hikes = hikes;
        this.comments = comments;
        this.photos = photos;
        this.photoFiles = photoFiles;
        this.avatars = avatars;
        this.jdbc = jdbc;
        this.mailer = mailer;
        this.clock = clock;
        this.reportTo = reportTo;
    }

    @Transactional
    public void report(UUID me, ContentReportWrite w) {
        UUID targetUser = switch (w.targetType()) {
            case USER -> first("select id from app_user where id = ? and deleted_at is null", w.targetId());
            // A hike the reporter may see, or one whose review is public on a route page. A review kept after
            // its author deleted the account still shows, as "Former member", so it can be reported.
            case HIKE -> hikes.canView(me, w.targetId())
                    ? first("select user_id from hike where id = ?", w.targetId())
                    : first("select h.user_id from hike h"
                            + " where h.id = ? and h.deleted_at is null and " + REVIEWED, w.targetId());
            case PHOTO -> photos.canView(me, w.targetId())
                    ? first("select user_id from photo where id = ?", w.targetId()) : null;
            case COMMENT -> comments.readableAuthor(me, w.targetId()).orElse(null);
            // Visits come with a later plan.
            default -> throw new BadRequestException(NOT_YET);
        };
        if (targetUser == null || targetUser.equals(me)) {
            throw notFound();
        }
        // One person's reports are written one at a time, so the daily cap and the repeat check hold. No key
        // update is enough for that, and leaves rows that only reference the person (key share) free to go in.
        // Asked again once held: an account deleted meanwhile reports nothing.
        if (jdbc.queryForList("select id from app_user where id = ? and deleted_at is null for no key update", me).isEmpty()) {
            throw notFound();
        }
        boolean repeat = Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists (select 1 from content_report where reporter_id = ? and target_type = ? and target_id = ?)",
                Boolean.class, me, w.targetType().name(), w.targetId()));
        if (repeat) {
            return;
        }
        Instant now = clock.instant();
        Integer recent = jdbc.queryForObject("select count(*) from content_report where reporter_id = ? and created_at > ?",
                Integer.class, me, at(now.minus(Duration.ofDays(1))));
        if (recent != null && recent >= MAX_PER_DAY) {
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, TOO_MANY);
        }
        String text = w.targetType() == TargetType.COMMENT ? textOf(w.targetId(), targetUser) : null;
        String note = w.note() == null ? "" : w.note();
        jdbc.update("insert into content_report (id, reporter_id, target_type, target_id, target_user_id, reason, note,"
                        + " created_at, reported_text) values (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                UUID.randomUUID(), me, w.targetType().name(), w.targetId(), targetUser, w.reason().name(), note, at(now),
                text);
        String reporterName = name(me);
        String subject = "Spoorsny report: " + w.reason() + " (" + w.targetType() + ")";
        String body = "Reason: " + w.reason() + "\n"
                + "Target: " + w.targetType() + " " + w.targetId() + "\n"
                + "Reported person: " + name(targetUser) + " (" + targetUser + ")\n"
                + "Reported by: " + reporterName + " (" + me + ")\n"
                + "Note: " + note + "\n"
                + "Time: " + now + "\n";
        sendAfterCommit(subject, body);
    }

    /**
     * A comment's text, held as it is until the report is in. Its author is held first, as deleting an account does,
     * so that the deletion comes wholly before (there is no comment left to report) or wholly after (and takes the copy).
     */
    private String textOf(UUID comment, UUID author) {
        jdbc.queryForList("select id from app_user where id = ? for key share", author);
        return jdbc.queryForList("select body from comment where id = ? and hidden_at is null for share", String.class, comment)
                .stream().findFirst().orElseThrow(ContentReportService::notFound);
    }

    private void sendAfterCommit(String subject, String body) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                try {
                    mailer.send(reportTo, subject, body);
                } catch (RuntimeException e) {
                    log.warn("Could not email a content report; it is kept in the admin list", e);
                }
            }
        });
    }

    @Transactional(readOnly = true)
    public List<AdminReport> list(Boolean open) {
        String filter = open == null ? "" : open ? " where r.resolved_at is null" : " where r.resolved_at is not null";
        return jdbc.query("""
                select r.id, r.target_type, r.target_id, r.target_user_id, tu.display_name as target_name,
                  tu.deleted_at as target_deleted, tu.avatar_id, rep.display_name as reporter_name, rep.deleted_at as reporter_deleted,
                  r.reason, r.note, r.created_at, r.resolved_at, r.resolution,
                  (select count(*) from content_report x
                    where x.target_type = r.target_type and x.target_id = r.target_id) as on_target,
                  h.title, left(h.description, 200) as description, h.review_note,
                  p.description as photo_description, p.user_id as photo_owner, p.deleted_at is null as photo_live,
                  coalesce(r.reported_text, c.body) as comment_body
                from content_report r
                left join app_user tu on tu.id = r.target_user_id
                left join app_user rep on rep.id = r.reporter_id
                left join hike h on r.target_type = 'HIKE' and h.id = r.target_id
                left join photo p on r.target_type = 'PHOTO' and p.id = r.target_id
                left join comment c on r.target_type = 'COMMENT' and c.id = r.target_id
                """ + filter + " order by r.created_at desc, r.id limit " + MAX_LISTED, (rs, i) -> {
            String resolution = rs.getString("resolution");
            OffsetDateTime resolved = rs.getObject("resolved_at", OffsetDateTime.class);
            String reporter = rs.getString("reporter_name") == null || rs.getTimestamp("reporter_deleted") != null
                    ? AccountDeletionService.FORMER_MEMBER : rs.getString("reporter_name");
            String target = rs.getString("target_name") == null || rs.getTimestamp("target_deleted") != null
                    ? AccountDeletionService.FORMER_MEMBER : rs.getString("target_name");
            TargetType type = TargetType.valueOf(rs.getString("target_type"));
            UUID targetId = rs.getObject("target_id", UUID.class);
            String excerpt = type == TargetType.PHOTO ? rs.getString("photo_description")
                    : type == TargetType.COMMENT ? rs.getString("comment_body")
                    : Stream.of(rs.getString("title"), rs.getString("description"), rs.getString("review_note"))
                            .filter(part -> part != null && !part.isEmpty()).collect(Collectors.joining("\n"));
            // The admin may look at a reported photo whatever its hike's visibility; a deleted one has no file.
            UUID photoOwner = rs.getObject("photo_owner", UUID.class);
            String photoThumbUrl = type == TargetType.PHOTO && photoOwner != null && rs.getBoolean("photo_live")
                    ? photoFiles.adminThumbUrl(targetId) : null;
            String avatarUrl = type == TargetType.USER ? avatars.adminUrl(targetId, rs.getObject("avatar_id", UUID.class)) : null;
            return new AdminReport(rs.getObject("id", UUID.class), type,
                    targetId, rs.getObject("target_user_id", UUID.class), target, reporter,
                    Reason.valueOf(rs.getString("reason")), rs.getString("note"),
                    rs.getObject("created_at", OffsetDateTime.class).toInstant(),
                    resolved == null ? null : resolved.toInstant(),
                    resolution == null ? null : Resolution.valueOf(resolution),
                    rs.getInt("on_target"), excerpt == null ? "" : excerpt, photoThumbUrl, avatarUrl);
        });
    }

    @Transactional
    public void hide(UUID reportId) {
        Target t = target(reportId);
        jdbc.update("update " + t.table() + " set hidden_at = coalesce(hidden_at, ?) where id = ?",
                at(clock.instant()), t.id());
        jdbc.update("update content_report set resolved_at = ?, resolution = 'HIDDEN', reported_text = null"
                        + " where target_type = ? and target_id = ? and resolved_at is null",
                at(clock.instant()), t.type(), t.id());
    }

    /** For a picture that breaks the rules on an account that otherwise may stay. */
    @Transactional
    public void removePicture(UUID reportId) {
        Target t = target(reportId);
        if (!t.type().equals("USER")) {
            throw notFound();
        }
        avatars.clear(t.id());
        jdbc.update("update content_report set resolved_at = ?, resolution = 'PICTURE_REMOVED' where id = ? and resolved_at is null",
                at(clock.instant()), reportId);
    }

    @Transactional
    public void unhide(UUID reportId) {
        Target t = target(reportId);
        jdbc.update("update " + t.table() + " set hidden_at = null where id = ?", t.id());
    }

    @Transactional
    public void dismiss(UUID reportId) {
        target(reportId);
        jdbc.update("update content_report set resolved_at = ?, resolution = 'DISMISSED', reported_text = null"
                        + " where id = ? and resolved_at is null",
                at(clock.instant()), reportId);
    }

    private record Target(String type, UUID id) {
        String table() {
            return switch (type) {
                case "USER" -> "app_user";
                case "PHOTO" -> "photo";
                case "COMMENT" -> "comment";
                default -> "hike";
            };
        }
    }

    private Target target(UUID reportId) {
        List<Target> found = jdbc.query("select target_type, target_id from content_report where id = ?",
                (rs, i) -> new Target(rs.getString("target_type"), rs.getObject("target_id", UUID.class)), reportId);
        if (found.isEmpty() || !List.of("USER", "HIKE", "PHOTO", "COMMENT").contains(found.get(0).type())) {
            throw notFound();
        }
        return found.get(0);
    }

    private UUID first(String sql, Object... args) {
        return jdbc.queryForList(sql, UUID.class, args).stream().findFirst().orElse(null);
    }

    private String name(UUID userId) {
        return jdbc.queryForObject("select display_name from app_user where id = ?", String.class, userId);
    }

    private static OffsetDateTime at(Instant t) {
        return t.atOffset(ZoneOffset.UTC);
    }

    private static ResponseStatusException notFound() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, NOT_FOUND);
    }
}
