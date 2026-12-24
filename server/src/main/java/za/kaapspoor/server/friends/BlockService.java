package za.kaapspoor.server.friends;

import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import za.kaapspoor.server.account.AccountDeletionService;
import za.kaapspoor.server.account.DisplayNames;
import za.kaapspoor.server.friends.FriendDtos.BlockedPerson;
import za.kaapspoor.server.social.SocialCleanup;

/**
 * Blocking is silent for the person blocked: their own request to the blocker is kept and marked declined, so it
 * still looks waiting to them, and nothing they can read changes.
 */
@Service
public class BlockService {

    private final JdbcTemplate jdbc;
    private final Relations relations;
    private final Clock clock;
    private final SocialCleanup social;

    BlockService(JdbcTemplate jdbc, Relations relations, Clock clock, SocialCleanup social) {
        this.social = social;
        this.jdbc = jdbc;
        this.relations = relations;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public List<BlockedPerson> list(UUID me) {
        return jdbc.query("select u.id, u.display_name, u.deleted_at is not null as gone from user_block b"
                        + " join app_user u on u.id = b.blocked where b.blocker = ?", (rs, i) -> {
                    String name = rs.getBoolean("gone") ? AccountDeletionService.FORMER_MEMBER : rs.getString("display_name");
                    return new BlockedPerson(rs.getObject("id", UUID.class), name, DisplayNames.initials(name));
                }, me).stream()
                .sorted(Comparator.comparing(BlockedPerson::displayName, String.CASE_INSENSITIVE_ORDER)
                        .thenComparing(BlockedPerson::id))
                .toList();
    }

    @Transactional
    public void block(UUID me, UUID target) {
        if (me.equals(target)) {
            throw notFound();
        }
        relations.lockPair(me, target);
        Integer users = jdbc.queryForObject(
                "select count(*) from app_user where id in (?, ?) and deleted_at is null", Integer.class, me, target);
        if (users == null || users < 2) {
            throw notFound();
        }
        OffsetDateTime now = clock.instant().atOffset(ZoneOffset.UTC);
        jdbc.update("insert into user_block (blocker, blocked, created_at) values (?, ?, ?) on conflict do nothing",
                me, target, now);
        jdbc.update("delete from friendship where user_a = least(?::uuid, ?::uuid) and user_b = greatest(?::uuid, ?::uuid)",
                me, target, me, target);
        // Mine goes, as a cancel would take it: one they declined is kept, cancelled, so a block and an unblock
        // cannot get past their decline.
        jdbc.update("update friend_request set cancelled_at = ? where from_user = ? and to_user = ?"
                + " and declined_at is not null and cancelled_at is null", now, me, target);
        jdbc.update("delete from friend_request where from_user = ? and to_user = ? and declined_at is null", me, target);
        // Theirs stays, marked declined, so it still looks waiting to them. An earlier decline keeps its time.
        jdbc.update("update friend_request set declined_at = ? where from_user = ? and to_user = ? and declined_at is null",
                now, target, me);
        // What each said on the other's hikes goes, for everyone, and does not come back on unblock.
        social.betweenBlocked(me, target);
    }

    @Transactional
    public void unblock(UUID me, UUID target) {
        jdbc.update("delete from user_block where blocker = ? and blocked = ?", me, target);
    }

    private static ResponseStatusException notFound() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, FriendService.NOT_FOUND);
    }
}
