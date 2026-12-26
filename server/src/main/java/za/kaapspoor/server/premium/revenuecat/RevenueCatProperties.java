package za.kaapspoor.server.premium.revenuecat;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * {@code kaapspoor.premium.revenuecat.*}, deployment config. Unset, nothing is ever asked of RevenueCat and
 * buying in the app is not available.
 *
 * @param apiKey RevenueCat's secret API key (KAAPSPOOR_PREMIUM_REVENUECAT_API_KEY)
 * @param webhookSecret what RevenueCat sends as the Authorization header (KAAPSPOOR_PREMIUM_REVENUECAT_WEBHOOK_SECRET)
 */
@ConfigurationProperties("kaapspoor.premium.revenuecat")
public record RevenueCatProperties(
        @DefaultValue("") String apiKey,
        @DefaultValue("") String webhookSecret,
        @DefaultValue("https://api.revenuecat.com/v1") String baseUrl) {

    /** Both or neither: with only one of them set, half the reports would be lost without a word. */
    public boolean configured() {
        return !apiKey.isBlank() && !webhookSecret.isBlank();
    }

    /** Never the key or the secret, wherever this is printed. */
    @Override
    public String toString() {
        return "RevenueCatProperties[configured=" + configured() + "]";
    }
}
