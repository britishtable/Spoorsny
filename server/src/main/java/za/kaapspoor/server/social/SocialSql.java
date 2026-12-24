package za.kaapspoor.server.social;

import za.kaapspoor.server.friends.Relations;

/** The conditions every read of a reaction or a comment shares. All use the named parameter :me, the reader. */
final class SocialSql {

    private SocialSql() {}

    /** True when the reader may see what the person in the app_user row {@code u} said: themselves, or anyone neither blocked, hidden nor gone. */
    static String authorShown(String u) {
        return "(" + u + ".id = :me or (" + u + ".hidden_at is null and " + u + ".deleted_at is null and not "
                + Relations.blockedSql(u + ".id") + "))";
    }

    /** True when the comment row {@code c} is not hidden by an admin, except from its author, nor reported by the reader. */
    static String commentShown(String c) {
        return "((" + c + ".hidden_at is null or " + c + ".user_id = :me) and not exists (select 1 from content_report cr"
                + " where cr.reporter_id = :me and cr.target_type = 'COMMENT' and cr.target_id = " + c + ".id))";
    }
}
