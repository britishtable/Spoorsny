package za.kaapspoor.server.hike;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.OptionalLong;
import java.util.Set;
import java.util.UUID;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.account.Verification;
import za.kaapspoor.server.hike.HikeDtos.HikeChanges;
import za.kaapspoor.server.hike.HikeDtos.HikeLine;
import za.kaapspoor.server.hike.HikeDtos.HikeLineWrite;
import za.kaapspoor.server.hike.HikeDtos.HikePlan;
import za.kaapspoor.server.hike.HikeDtos.HikeWrite;
import za.kaapspoor.server.hike.HikeDtos.LinePart;
import za.kaapspoor.server.hike.HikeDtos.LineUploadRequest;
import za.kaapspoor.server.hikemap.MapPictures;
import za.kaapspoor.server.media.MediaStore.Signed;
import za.kaapspoor.server.ownroute.LineFiles;
import za.kaapspoor.server.ownroute.OwnRouteLines;
import za.kaapspoor.server.ownroute.OwnRouteService;
import za.kaapspoor.server.photo.PhotoService;
import za.kaapspoor.server.route.RouteRepository;
import za.kaapspoor.server.social.SocialCleanup;
import za.kaapspoor.server.social.SocialDtos;
import za.kaapspoor.server.visit.VisitTicker;
import za.kaapspoor.server.web.BadRequestException;
import za.kaapspoor.server.web.RateLimits;
import za.kaapspoor.server.web.RateLimits.Limit;

@Service
public class HikeService {

    static final int MAX_NOTES = 5000;
    static final int MAX_TITLE = 120;
    static final int MAX_DESCRIPTION = 5000;
    static final int MAX_REVIEW_NOTE = 2000;
    static final int MAX_SAFETY_NOTE = 1000;
    static final int MAX_PLAN_ID = 200;
    static final int MAX_PAGE = 500;
    static final int MAX_SUMMARY_BYTES = 64 * 1024;
    static final LocalDate EARLIEST_DATE = LocalDate.of(1950, 1, 1);
    private static final Set<String> LINE_SOURCES = Set.of("IMPORTED", "RECORDED");

    private static final String LINE_TAKEN = "Another hike has that line.";
    private static final String OUTSIDE_PART = "A hike's line must be inside the part of its recording that is the hike.";
    private static final ZoneId SA = ZoneId.of("Africa/Johannesburg");

    private final HikeRepository hikes;
    private final RouteRepository routes;
    private final OwnRouteService ownRoutes;
    private final LineFiles files;
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final Clock clock;
    private final PhotoService photos;
    private final VisitTicker ticker;
    private final SocialCleanup social;
    private final MapPictures mapPictures;
    private final Verification verification;
    private final RateLimits limits;

    HikeService(HikeRepository hikes, RouteRepository routes, OwnRouteService ownRoutes, LineFiles files, JdbcTemplate jdbc,
            ObjectMapper json, Clock clock, PhotoService photos, VisitTicker ticker, SocialCleanup social,
            MapPictures mapPictures, Verification verification, RateLimits limits) {
        this.limits = limits;
        this.verification = verification;
        this.mapPictures = mapPictures;
        this.social = social;
        this.photos = photos;
        this.ticker = ticker;
        this.hikes = hikes;
        this.ownRoutes = ownRoutes;
        this.files = files;
        this.routes = routes;
        this.jdbc = jdbc;
        this.json = json;
        this.clock = clock;
    }

    @Transactional
    public HikeDtos.Hike upsert(UUID userId, UUID id, HikeWrite w) {
        // Rule 2: serialise this user's writes. Also proves the user exists and is not soft-deleted (rule 1).
        if (!lockActiveUser(userId)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);

        Optional<Hike> found = hikes.findById(id);
        if (found.isPresent() && !found.get().getUserId().equals(userId)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This hike id is already in use.");
        }
        validate(w, found.orElse(null), now);
        // To the millisecond, as the app keeps it: it sends a copy put right with the time it was given, and that must
        // not read as older than the copy it is of. Rows from before this may hold microseconds.
        Instant effective = min(w.updatedAt(), now).truncatedTo(ChronoUnit.MILLIS);
        boolean noneFits = false;
        if (!w.deleted()) {
            Optional<HikeWrite> fitted = withGiversPart(userId, id, found.orElse(null), w, now);
            noneFits = fitted.isEmpty();
            w = fitted.orElse(w);
            trimHolder(userId, id, w, now);
        }
        if (found.isPresent()) {
            Hike stored = found.get();
            Instant storedAt = stored.getClientUpdatedAt().truncatedTo(ChronoUnit.MILLIS);
            // A stored tombstone is final. An incoming delete skips last-write-wins (deletion beats any
            // edit, whichever is newer), but the LWW key never moves backwards.
            if (stored.isTombstone()) {
                return answer(stored);
            }
            // The hiker deleted a hike with no line. This one has a recording, which would go with it.
            if (w.deleted() && stored.unheardLine(w)) {
                return answer(stored);
            }
            if (storedAt.isAfter(effective)) {
                if (!w.deleted()) {
                    return noneFits ? answer(stored) : olderWrite(stored, w, now);
                }
                effective = storedAt;
            }
        }
        Hike hike = found.orElseGet(() -> new Hike(id, userId));
        UUID fileBefore = hike.getFileId();
        Bundle bundle = w.deleted() ? Bundle.AS_BEFORE : noneFits ? Bundle.STAYS : bundleOf(hike, w, now);
        OptionalLong file = w.deleted() || w.line() == null || bundle == Bundle.STAYS ? OptionalLong.empty() : fileFor(hike, w.line(), now);
        boolean onlyPart = file.isEmpty() && takesOnlyPart(hike, w, bundle, now);
        if (bundle == Bundle.GIVEN && file.isEmpty() && !onlyPart) {
            // A line refused because its file was trimmed is of more than that part, and so are the write's times and figures.
            bundle = trimmedAway(hike, w.line(), now) ? Bundle.STAYS : withoutItsLine(hike);
        }
        boolean removed = removesLineOf(hike, w);
        hike.apply(w, effective, nextRevision(userId), now, bundle == Bundle.STAYS);
        if (file.isPresent()) {
            takeLine(hike, w.line(), file.getAsLong(), now);
        } else if (onlyPart) {
            hike.takePart(w.line().part(), movedAt(w.line(), now));
        } else if (removed) {
            hike.removeLine();
        }
        // Another line than the one measured before, if any was, or another part of it, has its own figures, whatever
        // their mark, or none.
        if (!w.deleted() && (bundle == Bundle.GIVEN || bundle == Bundle.AS_BEFORE && hasFigures(w) && ofItsLine(w, hike)
                && mark(w.figuresMark()) >= mark(hike.getFiguresMark()))) {
            hike.takeFigures(w);
        }
        return save(hike, fileBefore, file.isPresent());
    }

    /**
     * What becomes of a hike's line, its times and box, its part, its figures, and the hike's own start and finish. They
     * go together: all of them are of one part of one recording.
     */
    private enum Bundle {
        /** The write's are taken, whatever its figures' mark, even from a write older than the hike. */
        GIVEN,
        /** As for a hike with no part: a newer write's are taken, and the figures by their mark. */
        AS_BEFORE,
        /** The stored ones stay, whatever the write says of them; the rest of it is taken. */
        STAYS
    }

    /**
     * The one place where this is decided, for a write that is not a deletion. The part has a last write of its own,
     * movedAt, apart from the hike's: a trim made offline outlives a title changed elsewhere, and an app that knows nothing
     * of parts, which sends the whole line or none, cannot undo one. Whether another file is there to be taken is asked
     * after this: see {@link #withoutItsLine}.
     */
    private static Bundle bundleOf(Hike stored, HikeWrite w, Instant now) {
        if (w.line() == null) {
            return withoutItsLine(stored);
        }
        boolean noLine = stored.getFileId() == null;
        if (!noLine && !w.line().fileId().equals(stored.getFileId())) {
            return Bundle.GIVEN;
        }
        // The part the hike has, or had when it lost its line: whose line is not remembered, so none comes in without a part.
        Instant before = stored.getPartMovedAt();
        Instant moved = movedAt(w.line(), now);
        if (moved == null ? before == null : moved.equals(before) && sameEnds(stored, w.line().part())) {
            return noLine ? Bundle.GIVEN : Bundle.AS_BEFORE;
        }
        return before == null || moved != null && moved.isAfter(before) ? Bundle.GIVEN : Bundle.STAYS;
    }

    private static boolean sameEnds(Hike stored, LinePart part) {
        return Objects.equals(stored.getPartFrom(), Hike.ms(part.from())) && Objects.equals(stored.getPartTo(), Hike.ms(part.to()));
    }

    /**
     * The write as it is when its line's file is another hike's to give up, and that hike has a part of it: with the narrower
     * of the two parts, and all that is of it. Or the file would bring to this hike what the hiker cut off one of
     * them. When each was moved says nothing of which is wider, and is not asked.
     *
     * @return empty when no line is to be taken. When each is wider on one side, the server has none that is inside both: the
     *     other hike keeps its own, and the phone, which is told of its part, sends one
     */
    private Optional<HikeWrite> withGiversPart(UUID userId, UUID id, Hike stored, HikeWrite w, Instant now) {
        HikeLineWrite line = w.line();
        if (line == null || line.fileId().equals(id)) {
            return Optional.of(w);
        }
        Hike giver = files.hikeWith(userId, line.fileId()).filter(line.fileId()::equals).flatMap(hikes::findById).orElse(null);
        if (giver == null || giver.getPartMovedAt() == null) {
            return Optional.of(w);
        }
        // Marks that the hike kept when it lost its line are asked first, with the move as the write has it: below it is made later.
        if (stored != null && bundleOf(stored, w, now) == Bundle.STAYS) {
            return Optional.of(w);
        }
        LinePart givers = toPartDto(giver);
        if (line.part() != null && within(line.part(), givers)) {
            // Later than the giver's, or that one, sent again, would count as the later word on this line.
            Instant after = Hike.ms(givers.movedAt()).plusMillis(1);
            Instant moved = movedAt(line, now);
            LinePart part = new LinePart(line.part().from(), line.part().to(), moved.isAfter(after) ? moved : after);
            return Optional.of(w.withBundle(new HikeLineWrite(line.fileId(), line.source(), line.startedAt(), line.endedAt(), line.bbox(),
                    line.line(), part), w.startedAt(), w.finishedAt(), w.distanceM(), w.ascentM(), w.movingS(), w.figuresMark()));
        }
        // A move that is still to come, by a clock that is fast, is taken as now each time it is sent: no stamp would hold
        // against the next time. The line waits until that moment has passed.
        if (line.part() != null && (!within(givers, line.part()) || !line.part().movedAt().isBefore(now))) {
            return Optional.empty();
        }
        // Later than the write's own, or that one, sent again, would count as the later word and widen the line.
        Instant wider = line.part() == null ? null : movedAt(line, now).plusMillis(1);
        LinePart part = wider == null || !wider.isAfter(givers.movedAt()) ? givers : new LinePart(givers.from(), givers.to(), wider);
        HikeLine has = toLineDto(giver);
        return Optional.of(w.withBundle(new HikeLineWrite(has.fileId(), has.source(), has.startedAt(), has.endedAt(), has.bbox(), has.line(), part),
                giver.getStartedAt(), giver.getFinishedAt(), giver.getDistanceM(), giver.getAscentM(), giver.getMovingS(), giver.getFiguresMark()));
    }

    /**
     * The made hike was trimmed on a phone that had not heard that another hike has its line by now. The hiker's last word
     * on where that walk ends is this one, so the hike with the line takes the part, with all that is of it; unless the part
     * is wider on either side than the one it has, for it may not show what was cut off there. Even when the made hike is deleted.
     */
    private void trimHolder(UUID userId, UUID id, HikeWrite w, Instant now) {
        HikeLineWrite line = w.line();
        if (line == null || line.part() == null || !line.fileId().equals(id)) {
            return;
        }
        Hike holder = files.hikeWith(userId, id).filter(h -> !h.equals(id)).flatMap(hikes::findById).orElse(null);
        if (holder == null) {
            return;
        }
        Instant before = holder.getPartMovedAt();
        if (before != null && !movedAt(line, now).isAfter(before) || !within(line.part(), new LinePart(holder.getPartFrom(), holder.getPartTo(), before))) {
            return;
        }
        takeLine(holder, line, holder.getFileBytes(), now);
        holder.takeFigures(w);
        holder.takeTimes(w);
        holder.touched(now);
        holder.received(nextRevision(userId), now);
        save(holder, id, true);
    }

    /** Neither end is wider than the other part's; an end that was never moved is the widest there is. */
    private static boolean within(LinePart part, LinePart other) {
        return (other.from() == null || part.from() != null && !before(part.from(), other.from()))
                && (other.to() == null || part.to() != null && !before(other.to(), part.to()));
    }

    /**
     * A later part for the made hike, whose line another hike has: it takes the part, and its figures, start and finish, but
     * no line.
     */
    private boolean takesOnlyPart(Hike hike, HikeWrite w, Bundle bundle, Instant now) {
        return bundle == Bundle.GIVEN && hike.getFileId() == null && w.line().part() != null && w.line().fileId().equals(hike.getId())
                && !movedAt(w.line(), now).equals(hike.getPartMovedAt()) && files.hikeWith(hike.getUserId(), hike.getId()).isPresent();
    }

    /** The write brings no line that can be taken: then its times and figures may be of more than the stored part. */
    private static Bundle withoutItsLine(Hike stored) {
        return stored.getPartMovedAt() == null ? Bundle.AS_BEFORE : Bundle.STAYS;
    }

    /** When the line's part was last moved, no later than now; null when it says nothing of one. */
    private static Instant movedAt(HikeLineWrite line, Instant now) {
        return line.part() == null ? null : Hike.ms(min(line.part().movedAt(), now));
    }

    private static void takeLine(Hike hike, HikeLineWrite line, long fileBytes, Instant now) {
        hike.takeLine(line, OwnRouteLines.toWkt(lineOf(line)), fileBytes, movedAt(line, now));
    }

    /**
     * A write older than the stored hike changes nothing in it but four things: a line the hiker deleted goes, as a
     * deleted hike does; a hike with no line gets the write's, with its figures, for its file may have come up after
     * another device's edit, unless the hike is shown to more people than the write says; a part of the hike's recording moved later than the stored one is taken, with all that is of it;
     * and better figures are taken, unless they are of another line or part than the hike's. A line given
     * to a hike with none has its ends hidden if the write asks for it, since it is that write that lets others see the
     * line; such a write never shows ends that are hidden.
     */
    private HikeDtos.Hike olderWrite(Hike stored, HikeWrite w, Instant now) {
        UUID file = stored.getFileId();
        Bundle bundle = bundleOf(stored, w, now);
        // Shared since with more people than this phone knew of: they are not to get a line its hiker never saw them given.
        boolean sharedWider = stored.getVisibility().compareTo(w.visibility()) > 0;
        boolean mayTake = bundle == Bundle.GIVEN && (w.line().fileId().equals(file)
                || file == null && !sharedWider && !heldByAnother(stored.getUserId(), stored.getId(), w.line().fileId()));
        OptionalLong given = mayTake ? fileFor(stored, w.line(), now) : OptionalLong.empty();
        if (given.isPresent()) {
            takeLine(stored, w.line(), given.getAsLong(), now);
            stored.takeFigures(w);
            // The hike's own times are of the part, and may lie outside it if they are not taken with it.
            if (w.line().part() != null) {
                stored.takeTimes(w);
            }
            if (file == null && Boolean.TRUE.equals(w.hideEnds())) {
                stored.hideEnds();
            }
        } else if (takesOnlyPart(stored, w, bundle, now)) {
            stored.takePart(w.line().part(), movedAt(w.line(), now));
            stored.takeFigures(w);
            stored.takeTimes(w);
        } else if (removesLine(w)) {
            if (!removesLineOf(stored, w)) {
                return answer(stored);
            }
            stored.removeLine();
        } else if ((bundle == Bundle.GIVEN ? withoutItsLine(stored) : bundle) != Bundle.STAYS
                && !(bundle == Bundle.GIVEN && trimmedAway(stored, w.line(), now)) && hasFigures(w) && ofItsLine(w, stored) && mark(w.figuresMark()) > mark(stored.getFiguresMark())) {
            stored.takeFigures(w);
        } else {
            return answer(stored);
        }
        stored.received(nextRevision(stored.getUserId()), now);
        return save(stored, file, given.isPresent());
    }

    /** @param newLine the hike has been given a line, which may be the one it had */
    private HikeDtos.Hike save(Hike changed, UUID fileBefore, boolean newLine) {
        UUID userId = changed.getUserId();
        UUID id = changed.getId();
        // Flushed, because the ticker reads the hike with SQL.
        Hike hike = hikes.saveAndFlush(changed);
        if (newLine || fileBefore != null && hike.getFileId() == null) {
            writeLine(hike);
        }
        if (fileBefore != null && !fileBefore.equals(hike.getFileId())) {
            files.deleteUnused(userId, fileBefore);
        }
        // What hid the ends, changed the line or took it off, or deleted the hike took its map picture with it.
        mapPictures.dropStale(userId, id);
        HikeDtos.Hike saved = answer(hike);
        if (hike.isTombstone()) {
            // The stored hike was live (a stored tombstone returned above): its photos, and what was said on it, go with it.
            photos.tombstoneAllOf(userId, id);
            social.ofTarget(SocialDtos.TargetType.HIKE, id);
        }
        // The places its line passes: ticked once it is finished, and gone with it when it is deleted.
        ticker.retick(userId, id);
        return saved;
    }

    /** The column is not mapped. Naming it in an update, and only that, gives the line's ends their hidden zones (V34). */
    private void writeLine(Hike hike) {
        jdbc.update("update hike set line = ST_GeogFromText(?::text) where id = ?", hike.getLineWkt(), hike.getId());
    }

    /**
     * The size of the line's file, once the file is this hike's to have; empty when the line is not to be taken. A hike
     * the app made for the recording gives it up to any other, and never takes it from one. The part it has of it goes
     * with the file: see {@link #withGiversPart}. A route to follow
     * with the file has been walked. The file the hike already has is not looked for: no edit waits for storage.
     */
    private OptionalLong fileFor(Hike hike, HikeLineWrite line, Instant now) {
        UUID userId = hike.getUserId();
        UUID fileId = line.fileId();
        if (fileId.equals(hike.getFileId())) {
            return OptionalLong.of(hike.getFileBytes());
        }
        if (heldByAnother(userId, hike.getId(), fileId)) {
            if (hike.getId().equals(fileId)) {
                return OptionalLong.empty();
            }
            throw new ResponseStatusException(HttpStatus.CONFLICT, LINE_TAKEN);
        }
        if (!fileId.equals(hike.getId()) && wasTrimmed(userId, line, now)) {
            return OptionalLong.empty();
        }
        OptionalLong bytes = files.forHike(userId, fileId);
        if (bytes.isPresent()) {
            files.hikeWith(userId, fileId).ifPresent(made -> giveUpLine(userId, made, now));
            ownRoutes.walked(userId, fileId, now);
        }
        return bytes;
    }

    /**
     * The hike made for the recording has a part of it and has lost its line, and this line is not of that part nor of a later
     * one. The part's own line is not here to be given in its place, so none is taken; nor are the write's start, finish and
     * figures, which are of that line: a hike new to the account has none until a line is taken.
     */
    private boolean wasTrimmed(UUID userId, HikeLineWrite line, Instant now) {
        Hike made = hikes.findById(line.fileId()).filter(h -> h.getUserId().equals(userId)).orElse(null);
        if (made == null || made.getFileId() != null || made.getPartMovedAt() == null) {
            return false;
        }
        Instant moved = movedAt(line, now);
        return moved == null || !moved.isAfter(made.getPartMovedAt()) && !(moved.equals(made.getPartMovedAt()) && sameEnds(made, line.part()));
    }

    /** The write's line is not taken for that reason, as {@link #fileFor} finds: the file is another's than the hike's own, and no hike has it. */
    private boolean trimmedAway(Hike hike, HikeLineWrite line, Instant now) {
        UUID fileId = line.fileId();
        return !fileId.equals(hike.getFileId()) && !fileId.equals(hike.getId()) && !heldByAnother(hike.getUserId(), hike.getId(), fileId)
                && wasTrimmed(hike.getUserId(), line, now);
    }

    /** Another live hike has the file, and is not the one the app made for it, which gives it up. */
    private boolean heldByAnother(UUID userId, UUID id, UUID fileId) {
        return files.hikeWith(userId, fileId).filter(h -> !h.equals(id) && !h.equals(fileId)).isPresent();
    }

    /**
     * Only the line goes, and not the part the hike is of it. The hike stays, whatever is in it: every recording saved in the app is a hike under its file's
     * id, and its name, route and day may be the hiker's own. The places its line passed are ticked no more, as
     * whenever a line comes off a hike: the hike that has the line now ticks them.
     */
    private void giveUpLine(UUID userId, UUID id, Instant now) {
        Hike made = hikes.findById(id).orElseThrow();
        made.received(nextRevision(userId), now);
        made.removeLine();
        // Before the other hike is saved: no two live hikes may have one file (hike_file_idx).
        writeLine(hikes.saveAndFlush(made));
        ticker.retick(userId, id);
    }

    private long nextRevision(UUID userId) {
        return jdbc.queryForObject(
                "update app_user set hike_revision = hike_revision + 1 where id = ? returning hike_revision",
                Long.class, userId);
    }

    private static boolean removesLine(HikeWrite w) {
        return Boolean.TRUE.equals(w.lineRemoved());
    }

    /** It takes off the line the hike has: not when it names another, which the hike had before. */
    private static boolean removesLineOf(Hike hike, HikeWrite w) {
        // A phone that knows of no line has none to remove, unless it names it.
        boolean anyLine = w.removedFileId() == null && !Boolean.TRUE.equals(w.knowsNoLine());
        return removesLine(w) && hike.getFileId() != null && (anyLine || hike.getFileId().equals(w.removedFileId()));
    }

    private static boolean hasFigures(HikeWrite w) {
        return w.distanceM() != null || w.ascentM() != null || w.movingS() != null;
    }

    /** False when the write's figures are of another line than the one the hike has on the account. */
    private static boolean ofItsLine(HikeWrite w, Hike hike) {
        if (removesLine(w)) {
            // Still on the hike: what the write removed was another.
            return hike.getFileId() == null;
        }
        return w.line() == null || hike.getFileId() == null || hike.getFileId().equals(w.line().fileId());
    }

    /** Not known is less than any. */
    private static int mark(Integer figuresMark) {
        return figuresMark == null ? -1 : figuresMark;
    }

    /** Null for a line with no stretch in it. */
    private static double[][][] lineOf(HikeLineWrite line) {
        double[][][] segments = OwnRouteLines.fromLists(line.line());
        return segments == null || segments.length == 0 ? null : segments;
    }

    /**
     * Where to send the file of the hike's line, before the hike is sent with it. Refused only for what would keep the
     * line from being taken: the hike can still be saved without it. A route's tombstone under the file's id is no
     * hindrance, for the hike that walked the route has its file.
     */
    @Transactional(readOnly = true)
    public Signed lineUploadUrl(UUID userId, UUID id, LineUploadRequest r) {
        if (!isActive(userId)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        // Storage costs money: only an account that has proven itself may put files in it. The app keeps the line and
        // tries again later, so it goes up once the address is verified.
        verification.require(userId);
        // Only then counted: an unconfirmed account's tries leave its allowance whole.
        limits.hit(Limit.UPLOAD_URL_ACCOUNT, userId.toString());
        if (r.fileId() == null) {
            throw new BadRequestException("A line's file needs its fileId.");
        }
        if (heldByAnother(userId, id, r.fileId())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, LINE_TAKEN);
        }
        return files.uploadUrl(userId, r.fileId(), r.bytes());
    }

    @Transactional(readOnly = true)
    public Signed lineFileUrl(UUID userId, UUID id) {
        if (!isActive(userId)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        return hikes.findById(id)
                .filter(h -> h.getUserId().equals(userId) && !h.isTombstone() && h.getFileId() != null)
                .map(h -> files.downloadUrl(userId, h.getFileId()))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
    }

    @Transactional(readOnly = true)
    public HikeChanges changes(UUID userId, long since, int limit) {
        if (!isActive(userId)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        if (since < 0) {
            throw new BadRequestException("since must not be negative.");
        }
        if (limit < 1) {
            throw new BadRequestException("limit must be at least 1.");
        }
        int size = Math.min(limit, MAX_PAGE);
        List<Hike> page = hikes.findByUserIdAndRevisionGreaterThanOrderByRevisionAsc(
                userId, since, Pageable.ofSize(size + 1));
        boolean hasMore = page.size() > size;
        List<Hike> shown = hasMore ? page.subList(0, size) : page;
        long next = shown.isEmpty() ? since : shown.get(shown.size() - 1).getRevision();
        Set<UUID> pictured = mapPictures.current(userId, shown.stream().map(Hike::getId).toList());
        return new HikeChanges(shown.stream().map(h -> toDto(h, pictured)).toList(), next, hasMore);
    }

    private boolean isActive(UUID userId) {
        Integer n = jdbc.queryForObject(
                "select count(*) from app_user where id = ? and deleted_at is null", Integer.class, userId);
        return n != null && n > 0;
    }

    /** Takes the row lock; false when the user is missing or soft-deleted. */
    private boolean lockActiveUser(UUID userId) {
        try {
            jdbc.queryForObject(
                    "select hike_revision from app_user where id = ? and deleted_at is null for update",
                    Long.class, userId);
            return true;
        } catch (EmptyResultDataAccessException e) {
            return false;
        }
    }

    /** @param stored the hike as the account has it, or null */
    private void validate(HikeWrite w, Hike stored, Instant now) {
        if (w.notes() == null || w.visibility() == null || w.updatedAt() == null) {
            throw new BadRequestException("notes, visibility and updatedAt are required.");
        }
        if (w.routeId() != null && !routes.existsById(w.routeId())) {
            throw new BadRequestException("That route does not exist.");
        }
        if (w.routeId() == null && !w.deleted() && (w.title() == null || w.title().isBlank())
                && w.line() == null && !(stored != null && (removesLine(w) || standsWithoutName(stored)))) {
            throw new BadRequestException("A hike needs a route, a title or a line.");
        }
        if (w.title() != null && w.title().length() > MAX_TITLE) {
            throw new BadRequestException("A title can be at most " + MAX_TITLE + " characters.");
        }
        if (w.description() != null && w.description().length() > MAX_DESCRIPTION) {
            throw new BadRequestException("A description can be at most " + MAX_DESCRIPTION + " characters.");
        }
        if (w.line() != null && Boolean.TRUE.equals(w.knowsNoLine())) {
            throw new BadRequestException("A write cannot both bring a line and know of none.");
        }
        if (!w.deleted()) {
            validateLine(w);
        }
        if (w.notes().length() > MAX_NOTES) {
            throw new BadRequestException("Notes can be at most " + MAX_NOTES + " characters.");
        }
        if (w.date() != null) {
            LocalDate latest = now.atZone(SA).toLocalDate().plusDays(1);
            if (w.date().isBefore(EARLIEST_DATE) || w.date().isAfter(latest)) {
                throw new BadRequestException("The date must be between 1950-01-01 and tomorrow.");
            }
        }
        if (w.finishedAt() != null) {
            if (w.startedAt() == null) {
                throw new BadRequestException("A finished hike needs a start time.");
            }
            if (w.finishedAt().isBefore(w.startedAt())) {
                throw new BadRequestException("A hike cannot finish before it starts.");
            }
        }
        if (w.review() != null && !w.deleted()) {
            validateReview(w, now);
        }
        HikePlan p = w.plan();
        if (p != null && (tooLong(p.approach()) || tooLong(p.main()) || tooLong(p.exit()))) {
            throw new BadRequestException("Plan route ids can be at most " + MAX_PLAN_ID + " characters.");
        }
        if (w.summary() != null && tooBig(w.summary())) {
            throw new BadRequestException("A hike summary can be at most 64 KB.");
        }
    }

    /** It has a line, or had only that and lost it: a later edit of it is not refused for want of a title. */
    private static boolean standsWithoutName(Hike stored) {
        return stored.getFileId() != null || stored.getRouteId() == null && stored.getTitle().isBlank();
    }

    private static void validateLine(HikeWrite w) {
        OwnRouteLines.checkFigures(w.distanceM(), w.ascentM(), w.movingS(), w.figuresMark(), "figuresMark");
        HikeLineWrite line = w.line();
        if (line == null) {
            return;
        }
        if (removesLine(w)) {
            throw new BadRequestException("A write cannot both bring a line and remove it.");
        }
        if (line.fileId() == null || !LINE_SOURCES.contains(line.source() == null ? "" : line.source())) {
            throw new BadRequestException("A line needs its fileId, and IMPORTED or RECORDED as its source.");
        }
        if (line.startedAt() != null && line.endedAt() != null && line.endedAt().isBefore(line.startedAt())) {
            throw new BadRequestException("A line cannot end before it starts.");
        }
        validatePart(w, line);
        if (line.bbox() != null && line.bbox().contains(null)) {
            throw new BadRequestException("bbox must be [west, south, east, north].");
        }
        OwnRouteLines.check(line.bbox() == null ? null : OwnRouteLines.fromList(line.bbox()), OwnRouteLines.fromLists(line.line()));
    }

    /** The database checks the line's times too (V35), and nothing checks the hike's but this. */
    private static void validatePart(HikeWrite w, HikeLineWrite line) {
        LinePart part = line.part();
        if (part == null) {
            return;
        }
        Instant from = Hike.ms(part.from());
        Instant to = Hike.ms(part.to());
        if (part.movedAt() == null || before(to, from) || from != null && from.equals(to)
                || before(line.startedAt(), from) || before(w.startedAt(), from)
                || before(to, line.endedAt()) || before(to, w.finishedAt())) {
            throw new BadRequestException(OUTSIDE_PART);
        }
    }

    /** To the millisecond. False when either is not known: an end that is not moved bounds nothing. */
    private static boolean before(Instant a, Instant b) {
        return a != null && b != null && Hike.ms(a).isBefore(Hike.ms(b));
    }

    private boolean tooBig(Map<String, Object> summary) {
        try {
            return json.writeValueAsBytes(summary).length > MAX_SUMMARY_BYTES;
        } catch (JsonProcessingException e) {
            throw new BadRequestException("That summary could not be read.");
        }
    }

    private void validateReview(HikeWrite w, Instant now) {
        HikeDtos.Review r = w.review();
        boolean blankNote = r.note() == null || r.note().isBlank();
        if (r.difficulty() == null && r.enjoyment() == null && r.safety() == null && r.navigation() == null
                && r.water() == null && blankNote) {
            throw new BadRequestException("A review needs at least one answer.");
        }
        if (r.enjoyment() != null && (r.enjoyment() < 1 || r.enjoyment() > 5)) {
            throw new BadRequestException("Enjoyment is a rating from 1 to 5.");
        }
        if ((r.note() != null && r.note().length() > MAX_REVIEW_NOTE)
                || (r.safetyNote() != null && r.safetyNote().length() > MAX_SAFETY_NOTE)) {
            throw new BadRequestException("That review is too long.");
        }
        if (r.safetyNote() != null && r.safety() == null) {
            throw new BadRequestException("Say whether it felt safe before saying what happened.");
        }
        if (w.startedAt() != null && w.finishedAt() == null) {
            throw new BadRequestException("Finish the hike before reviewing it.");
        }
        if (w.date() != null && w.date().isAfter(now.atZone(SA).toLocalDate())) {
            throw new BadRequestException("You can review a hike once it's happened.");
        }
    }

    private static boolean tooLong(String s) {
        return s != null && s.length() > MAX_PLAN_ID;
    }

    private static Instant min(Instant a, Instant b) {
        return a.isBefore(b) ? a : b;
    }

    private static HikeDtos.Review toReviewDto(HikeReview r) {
        return r == null ? null : new HikeDtos.Review(r.getDifficulty(), r.getEnjoyment(), r.getSafety(),
                r.getSafetyNote(), r.getNavigation(), r.getWater(), r.getNote());
    }

    private HikeDtos.Hike answer(Hike h) {
        return toDto(h, mapPictures.current(h.getUserId(), List.of(h.getId())));
    }

    private static HikeDtos.Hike toDto(Hike h, Set<UUID> pictured) {
        return new HikeDtos.Hike(h.getId(), h.getRouteId(), h.getHikedOn(), h.getNotes(), h.getVisibility(),
                h.getNotesVisibility(), h.getTitle(), h.getDescription(), h.isHideEnds(), h.getPlan(), h.getStartedAt(), h.getFinishedAt(),
                h.getClientUpdatedAt(), h.isTombstone(), h.getRevision(), toReviewDto(h.getReview()),
                h.getSummary(), h.isShareConfirmed(), h.isRouteFirst(), pictured.contains(h.getId()),
                toLineDto(h), toPartDto(h), h.getDistanceM(), h.getAscentM(), h.getMovingS(), h.getFiguresMark());
    }

    private static HikeLine toLineDto(Hike h) {
        return h.getFileId() == null ? null : new HikeLine(h.getFileId(), h.getLineSource(), h.getLineStartedAt(), h.getLineEndedAt(),
                h.getLineBbox() == null ? null : Arrays.stream(h.getLineBbox()).boxed().toList(),
                OwnRouteLines.toLists(OwnRouteLines.fromWkt(h.getLineWkt())), h.getFileBytes(), toPartDto(h));
    }

    private static LinePart toPartDto(Hike h) {
        return h.getPartMovedAt() == null ? null : new LinePart(h.getPartFrom(), h.getPartTo(), h.getPartMovedAt());
    }
}
