package za.kaapspoor.server.premium.revenuecat;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Clock;
import java.time.Instant;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.core.env.SystemEnvironmentPropertySource;
import org.springframework.web.client.RestClient;
import za.kaapspoor.server.premium.Cashier;
import za.kaapspoor.server.premium.PremiumProperties;

/** The names the owner sets with {@code fly secrets set} are the names the server reads. */
class RevenueCatSettingsTest {

    @Configuration
    @EnableConfigurationProperties(PremiumProperties.class)
    @Import({RevenueCatClient.class, RevenueCatCashier.class})
    static class Config {
        @Bean
        Clock clock() {
            return Clock.systemUTC();
        }

        @Bean
        RestClient.Builder builder() {
            return RestClient.builder();
        }
    }

    private static ApplicationContextRunner with(Map<String, Object> environment) {
        return new ApplicationContextRunner().withInitializer(c -> c.getEnvironment().getPropertySources()
                        .addFirst(new SystemEnvironmentPropertySource("test-systemEnvironment", environment)))
                .withUserConfiguration(Config.class);
    }

    @Test
    void bothValuesMakeTheTillReady() {
        with(Map.of("KAAPSPOOR_PREMIUM_REVENUECAT_API_KEY", "k", "KAAPSPOOR_PREMIUM_REVENUECAT_WEBHOOK_SECRET", "s",
                "KAAPSPOOR_PREMIUM_TESTER_OFFER_UNTIL", "2027-06-01T00:00:00Z")).run(c -> {
            assertThat(c.getBean(Cashier.class).configured()).isTrue();
            assertThat(c.getBean(PremiumProperties.class).testerOfferUntil()).isEqualTo(Instant.parse("2027-06-01T00:00:00Z"));
        });
    }

    @Test
    void oneAloneOrNoneDoesNot() {
        with(Map.of("KAAPSPOOR_PREMIUM_REVENUECAT_API_KEY", "k"))
                .run(c -> assertThat(c.getBean(Cashier.class).configured()).isFalse());
        with(Map.of("KAAPSPOOR_PREMIUM_REVENUECAT_API_KEY", "", "KAAPSPOOR_PREMIUM_REVENUECAT_WEBHOOK_SECRET", "s"))
                .run(c -> assertThat(c.getBeansOfType(Cashier.class).values()).noneMatch(Cashier::configured));
        with(Map.of()).run(c -> {
            assertThat(c).doesNotHaveBean(Cashier.class);
            assertThat(c.getBean(PremiumProperties.class).testerOfferUntil()).isNull();
        });
    }
}
