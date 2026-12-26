package za.kaapspoor.server.premium;

/** Google Play's page for this one subscription, where it is seen, paid for and cancelled. */
final class GooglePlay {

    /** https://developer.android.com/google/play/billing/subscriptions: the product and the app's package. */
    static final String MANAGE =
            "https://play.google.com/store/account/subscriptions?sku=premium&package=za.spoorsny.app";

    private GooglePlay() {}
}
