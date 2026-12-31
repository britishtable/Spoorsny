package za.kaapspoor.server.account;

import java.sql.Timestamp;
import java.time.Clock;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.hikemap.MapPictures;
import za.kaapspoor.server.media.MediaStore;
import za.kaapspoor.server.ownroute.LineFiles;
import za.kaapspoor.server.photo.PhotoService;
import za.kaapspoor.server.premium.PlayFarewell;
import za.kaapspoor.server.social.SocialCleanup;

/**
 * Deletes an account at its owner's request.
 *
 * <p>The account row stays as a marker, emptied of everything personal, because reviews and reports
 * point at it; the public queries already show such a row as "Former member". Everything private goes.
 * What the person shared with other hikers (reviews, reports, confirmations) goes or stays as they choose.
 */
@Service
public class AccountDeletionService {

    public static final String FORMER_MEMBER = "Former member";

    private static final Logger log = LoggerFactory.getLogger(AccountDeletionService.class);

    private final JdbcTemplate jdbc;
    private final MediaStore media;
    private final AvatarService avatars;
    private final Clock clock;
    private final SocialCleanup social;
    private final PlayFarewell play;
    private final BCryptPasswordEncoder encoder = new BCryptPasswordEncoder();

    AccountDeletionService(JdbcTemplate jdbc, MediaStore media, Clock clock, SocialCleanup social, AvatarService avatars,
            PlayFarewell play) {
        this.play = play;
        this.social = social;
        this.avatars = avatars;
        this.jdbc = jdbc;
        this.media = media;
        this.clock = clock;
    }

    /**
     * @param password the account's password; ignored for an account that has none (provider sign-in)
     * @param removeContributions also delete the person's reviews, reports and confirmations
     * @throws ResponseStatusException 401 when the account is already gone, 403 when the password is wrong
     */
    @Transactional
    public void delete(UUID userId, String password, boolean removeContributions) {
        // The row lock is the one hike and report writes take, so none can land half-way through.
        List<String> hashes = jdbc.query(
                "select password_hash from app_user where id = ? and deleted_at is null for update",
                (rs, n) -> rs.getString(1), userId);
        if (hashes.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        String hash = hashes.get(0);
        if (hash != null && (password == null || !encoder.matches(password, hash))) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "That password isn't right.");
        }

        // Before anything goes: it needs the address, whether it was confirmed, and the grants that make a test count.
        play.leaving(userId);

        jdbc.update("delete from refresh_token where user_id = ?", userId);
        jdbc.update("delete from password_reset where user_id = ?", userId);
        jdbc.update("delete from email_verification where user_id = ?", userId);
        jdbc.update("delete from identity where user_id = ?", userId);

        // Lines are private, and routes to follow too, so they go whatever is decided about the rest.
        removeLines(userId);
        // Route notes are private planning notes, like routes to follow: they go whatever is decided about the rest.
        jdbc.update("delete from route_note where user_id = ?", userId);
        // Photos go too, whoever could see them, and must go before any hike row they point at.
        removePhotos(userId);
        removeMapPictures(userId);
        // The places they ticked ("Been here") are theirs alone: they go whatever is decided about the rest,
        // after their photos and before any hike row they point at.
        removeVisits(userId);
        // What they said on others' hikes, and what was said on theirs, whatever is decided about the rest.
        social.ofUser(userId);
        avatars.clear(userId);

        if (removeContributions) {
            removeHikesAndReports(userId);
        } else {
            jdbc.update("update report set hike_id = null where user_id = ?", userId);
            jdbc.update("delete from hike where user_id = ? and (deleted_at is not null or not (" + REVIEWED + "))",
                    userId);
            // Without its times a walked hike looks like one logged by hand: whether it was shown is kept, for its review's month.
            jdbc.update("update hike set share_confirmed = finished_at is not null or (started_at is null and share_confirmed),"
                    + " notes = '', title = '', description = '', plan = null,"
                    + " summary = null, route_first = false,"
                    + " started_at = null, finished_at = null where user_id = ?", userId);
        }

        // Who they knew goes whatever is decided about the rest. Reports they filed lose their name but stay;
        // reports about them stay as they are (the row holds ids, no name), so a moderator's record survives.
        jdbc.update("delete from friendship where user_a = ? or user_b = ?", userId, userId);
        jdbc.update("delete from friend_request where from_user = ? or to_user = ?", userId, userId);
        jdbc.update("delete from user_block where blocker = ? or blocked = ?", userId, userId);
        jdbc.update("delete from friend_invite where user_id = ?", userId);
        jdbc.update("update content_report set reporter_id = null where reporter_id = ?", userId);

        // Premium given by hand ends with the account, and a tester code's place is free again. Subscription
        // and billing rows stay, tied to this marker row and no name, for as long as tax records must be kept.
        Timestamp now = Timestamp.from(clock.instant());
        // A grant's note goes: it is an admin's own words about the person, or names the club they tested with.
        jdbc.update("update premium_grant set revoked_at = coalesce(revoked_at, ?), note = '' where user_id = ?",
                now, userId);
        jdbc.update("delete from tester_code_use where user_id = ?", userId);

        // trial_used_at is kept: it is a date and no more, and the subscription rows that stay explain it.
        jdbc.update("update app_user set email = null, email_verified = false, password_hash = null,"
                        + " searchable = false, founding_tester = false, free_region_group = null,"
                        + " free_region_chosen_at = null, show_supporter_badge = true, display_name = ?, deleted_at = ? where id = ?",
                FORMER_MEMBER, now, userId);
    }

    /**
     * Deletes every route to follow of the user, and the line of every hike with its figures, and then the hidden zones
     * made for where hikes start and end, which the hikes point at. The files follow once the transaction commits; if
     * storage is down the daily sweep finds them. Also used when a never-verified account is claimed ({@link ClaimedAccount}).
     */
    void removeLines(UUID userId) {
        List<String> keys = jdbc.query("select file_id from hike where user_id = ? and file_id is not null"
                        + " union select id from own_route where user_id = ?",
                (rs, n) -> LineFiles.key(userId, rs.getObject(1, UUID.class)), userId, userId);
        jdbc.update("delete from own_route where user_id = ?", userId);
        // Writing the line takes its zones off the hike (V34's trigger).
        jdbc.update("update hike set line = null, line_bbox = null, line_source = null, line_started_at = null, line_ended_at = null,"
                + " part_from = null, part_to = null, part_moved_at = null,"
                + " distance_m = null, ascent_m = null, moving_s = null, figures_mark = null, file_id = null, file_bytes = 0"
                + " where user_id = ?", userId);
        jdbc.update("delete from hide_zone where user_id = ?", userId);
        deleteObjectsAfterCommit(keys);
    }

    /**
     * The one step that deletes a user's photos: every row, tombstones included (they point at hikes), and
     * both files of each once the transaction commits. Runs before any of the user's hikes are deleted: by
     * account deletion, and by {@link #removeHikesAndReports} (so a claimed account's hikes can go too).
     */
    void removePhotos(UUID userId) {
        List<String> keys = jdbc.query("delete from photo where user_id = ? returning id",
                (rs, n) -> (UUID) rs.getObject(1), userId).stream()
                .flatMap(id -> java.util.stream.Stream.of(
                        PhotoService.key(userId, id, PhotoService.FULL), PhotoService.key(userId, id, PhotoService.THUMB)))
                .toList();
        deleteObjectsAfterCommit(keys);
    }

    /** Deletes the kept map picture of every hike of the user, and each one's file once the transaction commits. */
    void removeMapPictures(UUID userId) {
        deleteObjectsAfterCommit(jdbc.query("delete from hike_map_picture where user_id = ? returning file_id",
                (rs, n) -> MapPictures.key(userId, rs.getObject(1, UUID.class)), userId));
    }

    /**
     * Deletes every visit of the user, by hand and from hikes, tombstones included. Runs after
     * {@link #removePhotos} (a photo may point at a visit) and before any of the user's hikes are deleted
     * (a visit may point at a hike): by account deletion, and by {@link #removeHikesAndReports}.
     */
    void removeVisits(UUID userId) {
        jdbc.update("delete from visit where user_id = ?", userId);
    }

    /**
     * Deletes every hike (and with it its review) and every report of the user, with the answers to those
     * reports and the user's own answers. Also used when a never-verified account is claimed.
     */
    void removeHikesAndReports(UUID userId) {
        removePhotos(userId);
        removeMapPictures(userId);
        removeVisits(userId);
        social.ofUser(userId);
        jdbc.update("delete from report_confirmation where user_id = ?"
                + " or report_id in (select id from report where user_id = ?)", userId, userId);
        jdbc.update("delete from report where user_id = ?", userId);
        jdbc.update("delete from hike where user_id = ?", userId);
    }

    /**
     * What whoever registered a never-verified account did about premium before its owner claimed it: the
     * tester code they used (it names their club), with the Premium it gave, and their free offline map. The
     * code's place is free again, so the owner may use it. Premium an admin gave by hand stays.
     */
    void removeTesterPremium(UUID userId) {
        jdbc.update("update premium_grant set revoked_at = coalesce(revoked_at, ?), note = ''"
                + " where user_id = ? and reason = 'TESTER'", Timestamp.from(clock.instant()), userId);
        jdbc.update("delete from tester_code_use where user_id = ?", userId);
        jdbc.update("update app_user set founding_tester = false, free_region_group = null,"
                + " free_region_chosen_at = null where id = ?", userId);
    }

    private void deleteObjectsAfterCommit(List<String> keys) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                for (String key : keys) {
                    try {
                        media.delete(key);
                    } catch (RuntimeException e) {
                        log.warn("Could not delete object {}; the sweep will retry", key, e);
                    }
                }
            }
        });
    }

    /** A hike that carries any review answer: the same test the public review query makes. */
    private static final String REVIEWED = "review_difficulty is not null or review_enjoyment is not null"
            + " or review_safety is not null or review_navigation is not null"
            + " or review_water is not null or review_note is not null";
}
