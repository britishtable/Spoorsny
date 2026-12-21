package za.kaapspoor.server.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.fasterxml.jackson.core.StreamReadConstraints;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import za.kaapspoor.server.TestcontainersConfig;

/** L6: a large body is refused before it is read, so a few dozen of them cannot exhaust a 512 MB machine. */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfig.class)
@ActiveProfiles("test")
class RequestSizeLimitTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;

    @Test
    void anAuthBodyOverSixteenKilobytesIs413() throws Exception {
        String body = "{\"email\":\"a@example.com\",\"password\":\"" + "x".repeat(20_000) + "\"}";
        MvcResult r = mvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON).content(body)).andReturn();
        assertThat(r.getResponse().getStatus()).isEqualTo(413);
        assertThat(r.getResponse().getContentType()).isEqualTo(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
    }

    @Test
    void anyOtherBodyOverOneMegabyteIs413EvenBeforeSignIn() throws Exception {
        String body = "{\"notes\":\"" + "x".repeat(1_100_000) + "\"}";
        assertThat(mvc.perform(put("/api/v1/hikes/" + UUID.randomUUID()).contentType(MediaType.APPLICATION_JSON).content(body))
                .andReturn().getResponse().getStatus()).isEqualTo(413);
    }

    @Test
    void jsonParsingIsBoundedToo() {
        StreamReadConstraints c = json.getFactory().streamReadConstraints();
        assertThat(c.getMaxStringLength()).isLessThanOrEqualTo(1_000_000);
        assertThat(c.getMaxDocumentLength()).isLessThanOrEqualTo(1_000_000);
    }
}
