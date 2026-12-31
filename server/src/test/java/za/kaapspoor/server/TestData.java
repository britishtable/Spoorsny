package za.kaapspoor.server;

import org.springframework.jdbc.core.JdbcTemplate;

/** Shared test fixtures. */
public final class TestData {

    private TestData() {}

    /** Deletes every row that references app_user, then the users, in foreign-key order. */
    public static void wipe(JdbcTemplate jdbc) {
        for (String table : new String[] {
            "tester_code_use", "tester_code", "billing_event", "premium_grant", "subscription",
            "reaction", "comment", "content_report", "friend_invite", "user_block", "friend_request", "friendship",
            "report_confirmation", "report", "route_note", "photo", "visit", "landmark", "hike", "own_route", "hide_zone", "password_reset", "email_verification", "identity", "refresh_token",
            "app_user"
        }) {
            jdbc.update("delete from " + table);
        }
    }
}
