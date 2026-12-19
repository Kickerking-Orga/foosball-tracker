package de.foosball.tracker;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class ScoutingApiTest {

    private static final String COUNTS = "{\"team\":\"away\",\"seconds\":12.5,\"passes\":[]}";
    /** The counts as a JSON string value inside a request body. */
    private static final String COUNTS_IN_JSON = COUNTS.replace("\"", "\\\"");

    @Autowired
    private MockMvc mockMvc;

    @Test
    void rejectsRequestsWithoutToken() throws Exception {
        mockMvc.perform(get("/api/players")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/scouting-recordings")).andExpect(status().isUnauthorized());
    }

    @Test
    void syncsPlayersWithLastWriteWinsAndTombstones() throws Exception {
        String bearer = bearer(register());
        UUID id = UUID.randomUUID();

        putPlayer(bearer, id, player("Gegner A", "attack", "2026-11-12T18:00:00Z", false))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.position").value("attack"));

        String initial = mockMvc.perform(get("/api/players").header("Authorization", bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.players.length()").value(1))
                .andReturn().getResponse().getContentAsString();
        String cursor = JsonPath.read(initial, "$.serverTime");

        // An older edit from another device loses against the stored version.
        putPlayer(bearer, id, player("Alt", "defense", "2026-11-12T17:00:00Z", false))
                .andExpect(jsonPath("$.name").value("Gegner A"));

        // The tombstone keeps nothing about the player, whatever the device sends.
        putPlayer(bearer, id, player("Gegner A", "defense", "2026-11-12T19:00:00Z", true))
                .andExpect(jsonPath("$.deleted").value(true))
                .andExpect(jsonPath("$.name").value(""));

        mockMvc.perform(get("/api/players").param("since", cursor).header("Authorization", bearer))
                .andExpect(jsonPath("$.players.length()").value(1))
                .andExpect(jsonPath("$.players[0].deleted").value(true));
        mockMvc.perform(get("/api/players").header("Authorization", bearer))
                .andExpect(jsonPath("$.players.length()").value(0));
    }

    @Test
    void keepsTheCountsOfARecordingAndDropsThemForTombstones() throws Exception {
        String bearer = bearer(register());
        UUID player = UUID.randomUUID();
        UUID id = UUID.randomUUID();
        putPlayer(bearer, player, player("Gegner B", "defense", "2026-11-12T18:00:00Z", false))
                .andExpect(status().isOk());

        putRecording(bearer, id, recording(player, "2026-11-12T18:00:00Z", false))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.playerId").value(player.toString()))
                .andExpect(jsonPath("$.data").value(COUNTS));

        putRecording(bearer, id, recording(player, "2026-11-12T19:00:00Z", true))
                .andExpect(jsonPath("$.deleted").value(true))
                .andExpect(jsonPath("$.data").value("{}"))
                .andExpect(jsonPath("$.title").value(""))
                .andExpect(jsonPath("$.playerId").doesNotExist());
    }

    @Test
    void acceptsAnEmptyNameOnlyForATombstone() throws Exception {
        String bearer = bearer(register());
        putPlayer(bearer, UUID.randomUUID(), player(" ", "attack", "2026-11-12T18:00:00Z", false))
                .andExpect(status().isBadRequest());
        putPlayer(bearer, UUID.randomUUID(), player("", "attack", "2026-11-12T18:00:00Z", true))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value(""));
    }

    @Test
    void rejectsARecordingForSomeoneElsesPlayer() throws Exception {
        UUID player = UUID.randomUUID();
        putPlayer(bearer(register()), player, player("Fremd", "attack", "2026-11-12T18:00:00Z", false))
                .andExpect(status().isOk());

        putRecording(bearer(register()), UUID.randomUUID(), recording(player, "2026-11-12T18:00:00Z", false))
                .andExpect(status().isBadRequest());
    }

    @Test
    void rejectsPlayerIdOfAnotherUser() throws Exception {
        UUID id = UUID.randomUUID();
        putPlayer(bearer(register()), id, player("Meiner", "attack", "2026-11-12T18:00:00Z", false))
                .andExpect(status().isOk());
        putPlayer(bearer(register()), id, player("Deiner", "attack", "2026-11-12T19:00:00Z", false))
                .andExpect(status().isConflict());
    }

    @Test
    void validatesPositionAndCounts() throws Exception {
        String bearer = bearer(register());
        putPlayer(bearer, UUID.randomUUID(), player("Torwart", "goalie", "2026-11-12T18:00:00Z", false))
                .andExpect(status().isBadRequest());
        putRecording(bearer, UUID.randomUUID(), """
                {"title": "video.mp4", "team": "away", "savedAt": "2026-11-12T18:00:00Z",
                 "data": "not json", "updatedAt": "2026-11-12T18:00:00Z"}
                """).andExpect(status().isBadRequest());
    }

    private ResultActions putPlayer(String bearer, UUID id, String body) throws Exception {
        return mockMvc.perform(put("/api/players/{id}", id)
                .header("Authorization", bearer)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body));
    }

    private ResultActions putRecording(String bearer, UUID id, String body) throws Exception {
        return mockMvc.perform(put("/api/scouting-recordings/{id}", id)
                .header("Authorization", bearer)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body));
    }

    private static String player(String name, String position, String updatedAt, boolean deleted) {
        return """
                {"name": "%s", "position": "%s", "createdAt": "2026-11-12T17:00:00Z",
                 "updatedAt": "%s", "deleted": %s}
                """.formatted(name, position, updatedAt, deleted);
    }

    private static String recording(UUID player, String updatedAt, boolean deleted) {
        return """
                {"playerId": %s, "title": "gegner.mp4", "team": "away", "savedAt": "2026-11-12T18:00:00Z",
                 "data": "%s", "updatedAt": "%s", "deleted": %s}
                """.formatted(player == null ? "null" : "\"" + player + "\"", COUNTS_IN_JSON, updatedAt, deleted);
    }

    private String register() throws Exception {
        String email = "scout-" + UUID.randomUUID() + "@example.test";
        mockMvc.perform(post("/api/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email": "%s", "password": "secret-password", "displayName": "Scout"}
                                """.formatted(email)))
                .andExpect(status().isCreated());
        return email;
    }

    private String bearer(String email) throws Exception {
        String body = mockMvc.perform(post("/api/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email": "%s", "password": "secret-password"}
                                """.formatted(email)))
                .andReturn().getResponse().getContentAsString();
        return "Bearer " + JsonPath.read(body, "$.token");
    }
}
