package za.kaapspoor.server.premium.revenuecat;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.Map;
import java.util.UUID;
import java.util.function.Supplier;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.http.HttpHeaders;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;
import za.kaapspoor.server.premium.CashierUnavailableException;

/** RevenueCat's REST API, version 1: https://www.revenuecat.com/docs/api-v1/customers and /transactions. */
@Component
@EnableConfigurationProperties(RevenueCatProperties.class)
public class RevenueCatClient implements RevenueCat {

    private final RestClient http;

    @Autowired
    RevenueCatClient(RevenueCatProperties properties, RestClient.Builder builder) {
        this(builder.requestFactory(withTimeouts()), properties);
    }

    /** For tests, which bind a mock server to the builder. */
    RevenueCatClient(RestClient.Builder builder, RevenueCatProperties properties) {
        this.http = builder
                .baseUrl(properties.baseUrl())
                .defaultHeader(HttpHeaders.AUTHORIZATION, "Bearer " + properties.apiKey())
                .build();
    }

    private static JdkClientHttpRequestFactory withTimeouts() {
        var factory = new JdkClientHttpRequestFactory(
                HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build());
        factory.setReadTimeout(Duration.ofSeconds(10));
        return factory;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    private record Answer(Subscriber subscriber) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    private record Subscriber(Map<String, Subscription> subscriptions) {}

    @Override
    public Map<String, Subscription> subscriptions(UUID userId) {
        Answer answer = call("read a customer", () ->
                http.get().uri("/subscribers/{id}", userId).retrieve().body(Answer.class));
        // An answer without the list is not the same as an empty list: that one ends subscriptions.
        if (answer == null || answer.subscriber() == null || answer.subscriber().subscriptions() == null) {
            throw new CashierUnavailableException("RevenueCat's answer has no list of subscriptions");
        }
        return answer.subscriber().subscriptions();
    }

    @Override
    public void cancel(UUID userId, String transaction) {
        call("cancel a subscription", () -> http.post()
                .uri("/subscribers/{id}/subscriptions/{transaction}/cancel", userId, transaction)
                .retrieve().toBodilessEntity());
    }

    @Override
    public void forget(UUID userId) {
        call("delete a customer", () -> {
            try {
                return http.delete().uri("/subscribers/{id}", userId).retrieve().toBodilessEntity();
            } catch (HttpClientErrorException.NotFound e) {
                return null;
            }
        });
    }

    /** Neither the address nor the answer goes into the message: both can hold what belongs to a person. */
    private static <T> T call(String what, Supplier<T> request) {
        try {
            return request.get();
        } catch (RestClientResponseException e) {
            throw new CashierUnavailableException(
                    "RevenueCat answered " + e.getStatusCode().value() + " when asked to " + what);
        } catch (RestClientException e) {
            throw new CashierUnavailableException("RevenueCat could not be asked to " + what, e);
        }
    }
}
