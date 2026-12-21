package za.kaapspoor.server.account;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;

@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfig.class)
@ActiveProfiles("test")
class MeApiTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;

    @BeforeEach
    void clean() {
        TestData.wipe(jdbc);
    }

    private String register() throws Exception {
        String body = mvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(
                                Map.of("email", "me@example.com", "password", "correct-horse", "displayName", "Sam"))))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        return json.readTree(body).get("accessToken").asText();
    }

    @Test
    void defaultVisibilityStartsFriendsAndCanChange() throws Exception {
        String t = register();
        mvc.perform(get("/api/v1/me").header("Authorization", "Bearer " + t))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.defaultHikeVisibility").value("FRIENDS"));
        mvc.perform(patch("/api/v1/me").header("Authorization", "Bearer " + t)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"defaultHikeVisibility\":\"PRIVATE\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.defaultHikeVisibility").value("PRIVATE"))
                .andExpect(jsonPath("$.displayName").value("Sam"));
        mvc.perform(patch("/api/v1/me").header("Authorization", "Bearer " + t)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"displayName\":\"Kim\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.displayName").value("Kim"))
                .andExpect(jsonPath("$.defaultHikeVisibility").value("PRIVATE"));
        mvc.perform(get("/api/v1/me").header("Authorization", "Bearer " + t))
                .andExpect(jsonPath("$.defaultHikeVisibility").value("PRIVATE"));
    }

    @Test
    void searchableStartsOffAndCanChange() throws Exception {
        String t = register();
        mvc.perform(get("/api/v1/me").header("Authorization", "Bearer " + t))
                .andExpect(jsonPath("$.searchable").value(false))
                .andExpect(jsonPath("$.friendsIntroSeen").value(false));
        mvc.perform(patch("/api/v1/me").header("Authorization", "Bearer " + t)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"searchable\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.searchable").value(true));
        mvc.perform(patch("/api/v1/me").header("Authorization", "Bearer " + t)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"displayName\":\"Kim\"}"))
                .andExpect(jsonPath("$.searchable").value(true));
        mvc.perform(patch("/api/v1/me").header("Authorization", "Bearer " + t)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"searchable\":false}"))
                .andExpect(jsonPath("$.searchable").value(false));
    }

    @Test
    void introSeenCannotBeUnset() throws Exception {
        String t = register();
        mvc.perform(patch("/api/v1/me").header("Authorization", "Bearer " + t)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"friendsIntroSeen\":true}"))
                .andExpect(jsonPath("$.friendsIntroSeen").value(true));
        mvc.perform(patch("/api/v1/me").header("Authorization", "Bearer " + t)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"friendsIntroSeen\":false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.friendsIntroSeen").value(true));
        mvc.perform(get("/api/v1/me").header("Authorization", "Bearer " + t))
                .andExpect(jsonPath("$.friendsIntroSeen").value(true));
    }

    @Test
    void photoBytesCountsLivePhotosOnly() throws Exception {
        String t = register();
        java.util.UUID me = jdbc.queryForObject("select id from app_user", java.util.UUID.class);
        java.util.UUID hike = java.util.UUID.randomUUID();
        jdbc.update("insert into hike (id, user_id, title, notes, visibility, notes_visibility, client_updated_at,"
                + " revision, received_at) values (?, ?, 'Walk', '', 'FRIENDS', 'PRIVATE', now(), 1, now())", hike, me);
        mvc.perform(get("/api/v1/me").header("Authorization", "Bearer " + t))
                .andExpect(jsonPath("$.photoBytes").value(0))
                .andExpect(jsonPath("$.photosPerHike").value(20));
        for (String deleted : new String[] {null, null, "now()"}) {
            jdbc.update("insert into photo (id, user_id, hike_id, width, height, full_bytes, thumb_bytes,"
                    + " client_updated_at, deleted_at, revision, received_at) values (?, ?, ?, 1600, 1200, 400000,"
                    + " 40000, now(), " + (deleted == null ? "null" : deleted) + ", 1, now())",
                    java.util.UUID.randomUUID(), me, hike);
        }
        mvc.perform(get("/api/v1/me").header("Authorization", "Bearer " + t))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.photoBytes").value(880000));
    }
}
