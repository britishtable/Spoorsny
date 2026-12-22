package za.kaapspoor.server.web;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

class RateLimitsTest {

    @Test
    void keepsNoMoreKeysThanItsBound() {
        // I3: endless addresses or emails must not grow the map without end on a 512 MB machine.
        RateLimits limits = new RateLimits(Clock.fixed(Instant.parse("2026-12-22T00:00:00Z"), ZoneOffset.UTC), true, 100);
        for (int i = 0; i < 1000; i++) {
            limits.check(RateLimits.Limit.LOGIN_FAILURES_ACCOUNT, "u" + i + "@example.com");
        }
        assertThat(limits.size()).isLessThanOrEqualTo(100);
    }

    @Test
    void ipv6IsKeyedOnItsSlash64AndIpv4OnTheWholeAddress() {
        assertThat(ip("2001:db8:1:2::1")).isEqualTo(ip("2001:0db8:0001:0002:ffff:ffff:ffff:ffff"));
        assertThat(ip("2001:db8:1:2::1")).isNotEqualTo(ip("2001:db8:1:3::1"));
        assertThat(ip("203.0.113.1")).isEqualTo("203.0.113.1");
        assertThat(ip("not an address")).isEqualTo("not an address");
    }

    private static String ip(String header) {
        MockHttpServletRequest r = new MockHttpServletRequest();
        r.addHeader("Fly-Client-IP", header);
        return RateLimits.clientIp(r);
    }
}
