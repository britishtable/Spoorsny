package za.kaapspoor.server.premium.revenuecat;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.headerDoesNotExist;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withException;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import java.io.IOException;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.client.ResponseCreator;
import org.springframework.web.client.RestClient;
import za.kaapspoor.server.premium.CashierUnavailableException;

/** The RevenueCat client against a mock server: never the real API. */
class RevenueCatClientTest {

    private static final UUID USER = UUID.fromString("7b0f0f0e-0000-4000-8000-000000000001");
    private static final String URL = "https://api.revenuecat.com/v1/subscribers/" + USER;

    /** The shape of RevenueCat's own example (docs/api-v1/customer-info-model), with a Google Play subscription. */
    private static final String BODY = """
            {"request_date": "2027-03-01T10:00:00Z", "request_date_ms": 1803895200000,
             "subscriber": {
               "entitlements": {"premium": {"expires_date": "2027-03-08T10:00:00Z", "grace_period_expires_date": null,
                 "product_identifier": "premium", "product_plan_identifier": "yearly", "purchase_date": "2027-03-01T10:00:00Z"}},
               "first_seen": "2027-03-01T09:00:00Z", "management_url": "https://play.google.com/store/account/subscriptions",
               "non_subscriptions": {}, "original_app_user_id": "7b0f0f0e-0000-4000-8000-000000000001",
               "subscriptions": {"premium": {
                 "auto_resume_date": null, "billing_issues_detected_at": null, "expires_date": "2027-03-08T10:00:00Z",
                 "grace_period_expires_date": null, "is_sandbox": true, "original_purchase_date": "2027-03-01T10:00:00Z",
                 "ownership_type": "PURCHASED", "period_type": "trial", "price": {"amount": 0.0, "currency": "ZAR"},
                 "product_plan_identifier": "yearly", "purchase_date": "2027-03-01T10:00:00Z", "refunded_at": null,
                 "store": "play_store", "store_transaction_id": "GPA.6801-7988-0152-76034..5",
                 "unsubscribe_detected_at": null}}}}
            """;

    private MockRestServiceServer server;
    private RevenueCatClient client;

    @BeforeEach
    void setUp() {
        RestClient.Builder builder = RestClient.builder();
        server = MockRestServiceServer.bindTo(builder).build();
        client = new RevenueCatClient(builder,
                new RevenueCatProperties("the-key", "the-secret", "https://api.revenuecat.com/v1"));
    }

    @Test
    void readsACustomersSubscriptions() {
        server.expect(requestTo(URL)).andExpect(method(HttpMethod.GET))
                .andExpect(header("Authorization", "Bearer the-key"))
                .andExpect(headerDoesNotExist("X-Platform")) // it would count as the customer using the app
                .andRespond(withSuccess(BODY, MediaType.APPLICATION_JSON));

        var found = client.subscriptions(USER);

        assertThat(found).containsOnlyKeys("premium");
        RevenueCat.Subscription s = found.get("premium");
        assertThat(s.expiresDate()).isEqualTo(Instant.parse("2027-03-08T10:00:00Z"));
        assertThat(s.originalPurchaseDate()).isEqualTo(Instant.parse("2027-03-01T10:00:00Z"));
        assertThat(s.periodType()).isEqualTo("trial");
        assertThat(s.productPlanIdentifier()).isEqualTo("yearly");
        assertThat(s.store()).isEqualTo("play_store");
        assertThat(s.storeTransactionId()).isEqualTo("GPA.6801-7988-0152-76034..5");
        assertThat(s.isSandbox()).isTrue();
        assertThat(s.refundedAt()).isNull();
        server.verify();
    }

    @Test
    void someoneRevenueCatHasJustMadeHasNothing() {
        server.expect(requestTo(URL)).andRespond(withStatus(HttpStatus.CREATED).contentType(MediaType.APPLICATION_JSON)
                .body("{\"subscriber\": {\"subscriptions\": {}}}"));
        assertThat(client.subscriptions(USER)).isEmpty();
    }

    private void unavailable(ResponseCreator response) {
        server.reset();
        server.expect(requestTo(URL)).andRespond(response);
        assertThatThrownBy(() -> client.subscriptions(USER)).isInstanceOf(CashierUnavailableException.class)
                .hasMessageNotContaining("the-key").hasMessageNotContaining(USER.toString());
    }

    @Test
    void anythingElseIsNoAnswerAndNeverAnEmptyOne() {
        unavailable(withStatus(HttpStatus.UNAUTHORIZED));
        unavailable(withStatus(HttpStatus.TOO_MANY_REQUESTS));
        unavailable(withStatus(HttpStatus.INTERNAL_SERVER_ERROR));
        unavailable(withException(new IOException("no route")));
        unavailable(withSuccess("not json", MediaType.APPLICATION_JSON));
        unavailable(withSuccess("{}", MediaType.APPLICATION_JSON));
        unavailable(withSuccess("{\"subscriber\": {}}", MediaType.APPLICATION_JSON));
    }

    @Test
    void cancelsAGooglePlaySubscription() {
        server.expect(requestTo(URL + "/subscriptions/GPA.3309-9122-6177-45730/cancel"))
                .andExpect(method(HttpMethod.POST)).andExpect(header("Authorization", "Bearer the-key"))
                .andRespond(withSuccess("{\"subscriber\": {}}", MediaType.APPLICATION_JSON));
        client.cancel(USER, "GPA.3309-9122-6177-45730");
        server.verify();
    }

    @Test
    void deletesACustomerAndOneAlreadyGoneIsFine() {
        server.expect(requestTo(URL)).andExpect(method(HttpMethod.DELETE)).andRespond(withSuccess());
        client.forget(USER);
        server.reset();
        server.expect(requestTo(URL)).andRespond(withStatus(HttpStatus.NOT_FOUND));
        client.forget(USER);
        server.reset();
        server.expect(requestTo(URL)).andRespond(withStatus(HttpStatus.FORBIDDEN));
        assertThatThrownBy(() -> client.forget(USER)).isInstanceOf(CashierUnavailableException.class);
    }

    @Test
    void theSettingsNeverPrintTheirValues() {
        assertThat(new RevenueCatProperties("the-key", "the-secret", "x").toString())
                .doesNotContain("the-key").doesNotContain("the-secret");
        assertThat(new RevenueCatProperties("the-key", " ", "x").configured()).isFalse();
        assertThat(new RevenueCatProperties("", "the-secret", "x").configured()).isFalse();
    }
}
