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
class GamesApiTest {

    private static final String DETAILS = "{\"goals\":[{\"team\":\"home\",\"seconds\":42.5}]}";
    /** The details as a JSON string value inside a request body. */
    private static final String DETAILS_IN_JSON = DETAILS.replace("\"", "\\\"");

    @Autowired
    private MockMvc mockMvc;

    @Test
    void rejectsRequestsWithoutToken() throws Exception {
        mockMvc.perform(get("/api/games")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/games/{id}/video",UUID.randomUUID())).andExpect(status().isUnauthorized());
        mockMvc.perform(put("/api/games/{id}/video",UUID.randomUUID())).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/player-notes")).andExpect(status().isUnauthorized());
    }

    @Test
    void syncsGamesWithLastWriteWinsAndTombstones() throws Exception {
        String bearer = bearer(register());
        UUID player = UUID.randomUUID();
        UUID id = UUID.randomUUID();

        putGame(bearer, id, game("Liga 1", "2v2", player, 5, "2026-11-12T18:00:00Z", false))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.format").value("2v2"))
                .andExpect(jsonPath("$.homeAttackId").value(player.toString()))
                .andExpect(jsonPath("$.scoreHome").value(5))
                .andExpect(jsonPath("$.data").value(DETAILS));

        String initial = mockMvc.perform(get("/api/games").header("Authorization", bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.games.length()").value(1))
                .andReturn().getResponse().getContentAsString();
        String cursor = JsonPath.read(initial, "$.serverTime");

        // An older edit from another device loses against the stored version.
        putGame(bearer, id, game("Alt", "1v1", null, 0, "2026-11-12T17:00:00Z", false))
                .andExpect(jsonPath("$.title").value("Liga 1"))
                .andExpect(jsonPath("$.scoreHome").value(5));

        putGame(bearer, id, game("Liga 1", "2v2", player, 5, "2026-11-12T19:00:00Z", true))
                .andExpect(jsonPath("$.deleted").value(true))
                .andExpect(jsonPath("$.data").value("{}"))
                .andExpect(jsonPath("$.title").value(""))
                .andExpect(jsonPath("$.homeAttackId").doesNotExist());

        mockMvc.perform(get("/api/games").param("since", cursor).header("Authorization", bearer))
                .andExpect(jsonPath("$.games.length()").value(1))
                .andExpect(jsonPath("$.games[0].deleted").value(true));
        mockMvc.perform(get("/api/games").header("Authorization", bearer))
                .andExpect(jsonPath("$.games.length()").value(0));
    }

    @Test
    void syncsNotesWithLastWriteWinsAndTombstones() throws Exception {
        String bearer = bearer(register());
        UUID player = UUID.randomUUID();
        UUID game = UUID.randomUUID();
        UUID id = UUID.randomUUID();

        putNote(bearer, id, note(player, game, "weakness", "Schwach im Passspiel", "2026-11-12T18:00:00Z", false))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.playerId").value(player.toString()))
                .andExpect(jsonPath("$.gameId").value(game.toString()))
                .andExpect(jsonPath("$.kind").value("weakness"))
                .andExpect(jsonPath("$.source").value("auto"))
                .andExpect(jsonPath("$.insightKey").value("pass-success"));

        String initial = mockMvc.perform(get("/api/player-notes").header("Authorization", bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.notes.length()").value(1))
                .andReturn().getResponse().getContentAsString();
        String cursor = JsonPath.read(initial, "$.serverTime");

        // An older edit from another device loses against the stored version.
        putNote(bearer, id, note(player, game, "strength", "Alt", "2026-11-12T17:00:00Z", false))
                .andExpect(jsonPath("$.kind").value("weakness"))
                .andExpect(jsonPath("$.text").value("Schwach im Passspiel"));

        // Tombstones only carry the deletion: the text goes, even if the device still sends it.
        putNote(bearer, id, note(player, game, "weakness", "Schwach im Passspiel", "2026-11-12T19:00:00Z", true))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.deleted").value(true))
                .andExpect(jsonPath("$.text").value(""))
                .andExpect(jsonPath("$.area").value(""));

        mockMvc.perform(get("/api/player-notes").param("since", cursor).header("Authorization", bearer))
                .andExpect(jsonPath("$.notes.length()").value(1))
                .andExpect(jsonPath("$.notes[0].deleted").value(true));
        mockMvc.perform(get("/api/player-notes").header("Authorization", bearer))
                .andExpect(jsonPath("$.notes.length()").value(0));
    }

    @Test
    void keepsGamesAndNotesOfOtherUsersApart() throws Exception {
        String owner = bearer(register());
        String other = bearer(register());
        UUID player = UUID.randomUUID();
        UUID gameId = UUID.randomUUID();
        UUID noteId = UUID.randomUUID();
        putGame(owner, gameId, game("Meins", "1v1", null, 1, "2026-11-12T18:00:00Z", false))
                .andExpect(status().isOk());
        putNote(owner, noteId, note(player, gameId, "strength", "Starker Schuss", "2026-11-12T18:00:00Z", false))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/games").header("Authorization", other))
                .andExpect(jsonPath("$.games.length()").value(0));
        mockMvc.perform(get("/api/player-notes").header("Authorization", other))
                .andExpect(jsonPath("$.notes.length()").value(0));

        putGame(other, gameId, game("Deins", "1v1", null, 1, "2026-11-12T19:00:00Z", false))
                .andExpect(status().isConflict());
        putNote(other, noteId, note(player, null, "strength", "Deins", "2026-11-12T19:00:00Z", false))
                .andExpect(status().isConflict());
        // Someone else's game is refused like someone else's player.
        putNote(other, UUID.randomUUID(), note(player, gameId, "strength", "Deins", "2026-11-12T19:00:00Z", false))
                .andExpect(status().isBadRequest());
    }

    @Test
    void rejectsAGameOrNoteForSomeoneElsesPlayer() throws Exception {
        UUID player = UUID.randomUUID();
        mockMvc.perform(put("/api/players/{id}", player)
                        .header("Authorization", bearer(register()))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"name": "Fremd", "position": "attack", "createdAt": "2026-11-12T17:00:00Z",
                                 "updatedAt": "2026-11-12T18:00:00Z", "deleted": false}
                                """))
                .andExpect(status().isOk());

        String bearer = bearer(register());
        putGame(bearer, UUID.randomUUID(), game("Liga 2", "2v2", player, 5, "2026-11-12T18:00:00Z", false))
                .andExpect(status().isBadRequest());
        putNote(bearer, UUID.randomUUID(), note(player, null, "strength", "Schnell", "2026-11-12T18:00:00Z", false))
                .andExpect(status().isBadRequest());
    }

    @Test
    void validatesFormatScoresAndNotes() throws Exception {
        String bearer = bearer(register());
        UUID player = UUID.randomUUID();
        putGame(bearer, UUID.randomUUID(), game("Liga 3", "3v3", null, 5, "2026-11-12T18:00:00Z", false))
                .andExpect(status().isBadRequest());
        putGame(bearer, UUID.randomUUID(), game("Liga 3", "2v2", null, 100, "2026-11-12T18:00:00Z", false))
                .andExpect(status().isBadRequest());
        putGame(bearer, UUID.randomUUID(), game(" ", "2v2", null, 5, "2026-11-12T18:00:00Z", false))
                .andExpect(status().isBadRequest());
        putNote(bearer, UUID.randomUUID(), note(player, null, "neutral", "Schnell", "2026-11-12T18:00:00Z", false))
                .andExpect(status().isBadRequest());
        putNote(bearer, UUID.randomUUID(), note(player, null, "strength", " ", "2026-11-12T18:00:00Z", false))
                .andExpect(status().isBadRequest());
    }

    private ResultActions putGame(String bearer, UUID id, String body) throws Exception {
        return mockMvc.perform(put("/api/games/{id}", id)
                .header("Authorization", bearer)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body));
    }

    private ResultActions putNote(String bearer, UUID id, String body) throws Exception {
        return mockMvc.perform(put("/api/player-notes/{id}", id)
                .header("Authorization", bearer)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body));
    }

    private static String game(
            String title, String format, UUID homeAttack, int scoreHome, String updatedAt, boolean deleted) {
        return """
                {"title": "%s", "playedAt": "2026-11-12T17:30:00Z", "format": "%s", "homeAttackId": %s,
                 "homeDefenseId": null, "awayAttackId": null, "awayDefenseId": null, "scoreHome": %d,
                 "scoreAway": 3, "data": "%s", "updatedAt": "%s", "deleted": %s}
                """.formatted(title, format, uuid(homeAttack), scoreHome, DETAILS_IN_JSON, updatedAt, deleted);
    }

    private static String note(UUID player, UUID game, String kind, String text, String updatedAt, boolean deleted) {
        return """
                {"playerId": %s, "gameId": %s, "kind": "%s", "area": "pass", "text": "%s", "source": "auto",
                 "insightKey": "pass-success", "createdAt": "2026-11-12T17:00:00Z", "updatedAt": "%s",
                 "deleted": %s}
                """.formatted(uuid(player), uuid(game), kind, text, updatedAt, deleted);
    }

    /** An optional id as a JSON value. */
    private static String uuid(UUID id) {
        return id == null ? "null" : "\"" + id + "\"";
    }

    private String register() throws Exception {
        String email = "games-" + UUID.randomUUID() + "@example.test";
        mockMvc.perform(post("/api/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email": "%s", "password": "secret-password", "displayName": "Spieler"}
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
