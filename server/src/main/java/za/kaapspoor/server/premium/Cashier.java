package za.kaapspoor.server.premium;

import java.util.List;
import java.util.UUID;

/** One side's till: RevenueCat for Google Play, Paystack for the website. Neither is written yet. */
public interface Cashier {

    Source source();

    /** False until its keys are set: then nothing is asked of it. */
    boolean configured();

    /** Every subscription this cashier holds for the account, as it stands now. Throws when it cannot be reached. */
    List<SubscriptionSnapshot> fetch(UUID userId);
}
