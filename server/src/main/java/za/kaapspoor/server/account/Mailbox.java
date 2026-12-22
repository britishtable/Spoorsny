package za.kaapspoor.server.account;

/**
 * One inbox as a key (I4): an address with any {@code +tag} dropped, and for Gmail its dots dropped and
 * googlemail.com read as gmail.com, so {@code s.am+1@gmail.com} and {@code sam@googlemail.com} are one
 * mailbox. A catch-all domain still gives many: nothing here can tell. An account with no email (a provider
 * sign-in without one) is its own mailbox.
 */
public final class Mailbox {

    private Mailbox() {}

    /** SQL for the mailbox of the {@code app_user} row under {@code alias}. */
    public static String sql(String alias) {
        String email = "lower(" + alias + ".email)";
        String local = "split_part(split_part(" + email + ", '@', 1), '+', 1)";
        String domain = "split_part(" + email + ", '@', 2)";
        return "coalesce(case when " + domain + " in ('gmail.com', 'googlemail.com')"
                + " then replace(" + local + ", '.', '') || '@gmail.com'"
                + " else " + local + " || '@' || " + domain + " end, " + alias + ".id::text)";
    }
}
