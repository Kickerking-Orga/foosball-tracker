package de.foosball.tracker;

import static org.hamcrest.Matchers.matchesPattern;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import java.util.Locale;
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
class TeamsApiTest {

    /** Crockford's base32 without I, L, O and U. */
    private static final String JOIN_CODE = "[0-9A-HJKMNP-TV-Z]{10}";

    @Autowired
    private MockMvc mockMvc;

    @Test
    void rejectsRequestsWithoutToken() throws Exception {
        mockMvc.perform(get("/api/teams")).andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/teams/join")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"code": "ABCDEFGHJK"}
                                """))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void createsAndJoinsATeam() throws Exception {
        String owner = bearer(register());
        String member = bearer(register());

        String team = createTeam(owner, "  Kickerfreunde  ")
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.name").value("Kickerfreunde"))
                .andExpect(jsonPath("$.role").value("owner"))
                .andExpect(jsonPath("$.joinCode").value(matchesPattern(JOIN_CODE)))
                .andExpect(jsonPath("$.members.length()").value(1))
                .andExpect(jsonPath("$.members[0].userId").value(userId(owner)))
                .andExpect(jsonPath("$.members[0].role").value("owner"))
                .andReturn().getResponse().getContentAsString();
        String id = JsonPath.read(team, "$.id");
        String code = JsonPath.read(team, "$.joinCode");

        // Codes are compared case-insensitively; only the owner gets to see them.
        join(member, code.toLowerCase(Locale.ROOT))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(id))
                .andExpect(jsonPath("$.role").value("member"))
                .andExpect(jsonPath("$.joinCode").value(nullValue()))
                .andExpect(jsonPath("$.members.length()").value(2))
                .andExpect(jsonPath("$.members[1].userId").value(userId(member)))
                .andExpect(jsonPath("$.members[1].displayName").value("Teamspieler"))
                .andExpect(jsonPath("$.members[1].role").value("member"));
        // Joining again changes nothing.
        join(member, code)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.members.length()").value(2));

        mockMvc.perform(get("/api/teams").header("Authorization", member))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value(id))
                .andExpect(jsonPath("$[0].joinCode").value(nullValue()));
        mockMvc.perform(get("/api/teams").header("Authorization", owner))
                .andExpect(jsonPath("$[0].joinCode").value(code));
        join(bearer(register()), "0000000000").andExpect(status().isNotFound());
    }

    @Test
    void validatesTeamNames() throws Exception {
        String bearer = bearer(register());
        createTeam(bearer, " ").andExpect(status().isBadRequest());
        createTeam(bearer, "x".repeat(61)).andExpect(status().isBadRequest());
        createTeam(bearer, " " + "x".repeat(60) + " ")
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.name").value("x".repeat(60)));
    }

    @Test
    void onlyTheOwnerRenewsTheJoinCode() throws Exception {
        String owner = bearer(register());
        String member = bearer(register());
        String team = createTeam(owner, "Team").andReturn().getResponse().getContentAsString();
        String id = JsonPath.read(team, "$.id");
        String oldCode = JsonPath.read(team, "$.joinCode");
        join(member, oldCode).andExpect(status().isOk());

        String renewed = mockMvc.perform(post("/api/teams/{id}/code", id).header("Authorization", owner))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.joinCode").value(matchesPattern(JOIN_CODE)))
                .andExpect(jsonPath("$.members.length()").value(2))
                .andReturn().getResponse().getContentAsString();
        join(bearer(register()), oldCode).andExpect(status().isNotFound());
        join(bearer(register()), JsonPath.read(renewed, "$.joinCode")).andExpect(status().isOk());

        mockMvc.perform(post("/api/teams/{id}/code", id).header("Authorization", member))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/teams/{id}/code", id).header("Authorization", bearer(register())))
                .andExpect(status().isNotFound());
    }

    @Test
    void membersLeaveAndTheOwnerRemovesThem() throws Exception {
        String owner = bearer(register());
        String first = bearer(register());
        String second = bearer(register());
        UUID team = team(owner, first, second);

        // Members can only remove themselves.
        removeMember(first, team, userId(second)).andExpect(status().isForbidden());
        removeMember(first, team, userId(owner)).andExpect(status().isForbidden());
        removeMember(bearer(register()), team, userId(first)).andExpect(status().isNotFound());

        removeMember(first, team, userId(first)).andExpect(status().isNoContent());
        mockMvc.perform(get("/api/teams").header("Authorization", first))
                .andExpect(jsonPath("$.length()").value(0));

        // The owner can only leave as the last member.
        removeMember(owner, team, userId(owner)).andExpect(status().isConflict());
        removeMember(owner, team, userId(second)).andExpect(status().isNoContent());
        removeMember(owner, team, userId(second)).andExpect(status().isNotFound());
        mockMvc.perform(get("/api/teams").header("Authorization", owner))
                .andExpect(jsonPath("$[0].members.length()").value(1));
    }

    @Test
    void membersReadAndEditTheItemsOfTheirTeam() throws Exception {
        String owner = bearer(register());
        String member = bearer(register());
        UUID team = team(owner, member);
        UUID player = UUID.randomUUID();
        UUID game = UUID.randomUUID();

        putItem(owner, "/api/players", player, player("Gegner A", team, "2026-11-12T18:00:00Z"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.teamId").value(team.toString()));
        String initial = mockMvc.perform(get("/api/players").header("Authorization", owner))
                .andReturn().getResponse().getContentAsString();
        String cursor = JsonPath.read(initial, "$.serverTime");

        mockMvc.perform(get("/api/players").header("Authorization", member))
                .andExpect(jsonPath("$.players.length()").value(1))
                .andExpect(jsonPath("$.players[0].id").value(player.toString()))
                .andExpect(jsonPath("$.players[0].teamId").value(team.toString()));
        putItem(member, "/api/players", player, player("Gegner B", team, "2026-11-12T19:00:00Z"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("Gegner B"));
        mockMvc.perform(get("/api/players").param("since", cursor).header("Authorization", owner))
                .andExpect(jsonPath("$.players.length()").value(1))
                .andExpect(jsonPath("$.players[0].name").value("Gegner B"));

        // The player of the team can be used in the member's own and in the team's items.
        putItem(member, "/api/scouting-recordings", UUID.randomUUID(),
                recording(player, null, "2026-11-12T18:00:00Z"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.teamId").value(nullValue()));
        putItem(member, "/api/games", game, game(player, team, "2026-11-12T18:00:00Z"))
                .andExpect(status().isOk());
        putItem(member, "/api/player-notes", UUID.randomUUID(), note(player, game, team, "2026-11-12T18:00:00Z"))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/scouting-recordings").header("Authorization", owner))
                .andExpect(jsonPath("$.recordings.length()").value(0));
        mockMvc.perform(get("/api/games").header("Authorization", owner))
                .andExpect(jsonPath("$.games.length()").value(1))
                .andExpect(jsonPath("$.games[0].teamId").value(team.toString()));
        mockMvc.perform(get("/api/player-notes").header("Authorization", owner))
                .andExpect(jsonPath("$.notes.length()").value(1))
                .andExpect(jsonPath("$.notes[0].gameId").value(game.toString()));
    }

    @Test
    void outsidersNeitherSeeNorWriteTheItemsOfATeam() throws Exception {
        String owner = bearer(register());
        String outsider = bearer(register());
        UUID team = team(owner);
        UUID player = UUID.randomUUID();
        UUID game = UUID.randomUUID();
        putItem(owner, "/api/players", player, player("Gegner", team, "2026-11-12T18:00:00Z"))
                .andExpect(status().isOk());
        putItem(owner, "/api/games", game, game(player, team, "2026-11-12T18:00:00Z"))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/players").header("Authorization", outsider))
                .andExpect(jsonPath("$.players.length()").value(0));
        mockMvc.perform(get("/api/games").header("Authorization", outsider))
                .andExpect(jsonPath("$.games.length()").value(0));

        putItem(outsider, "/api/players", player, player("Meins", null, "2026-11-12T19:00:00Z"))
                .andExpect(status().isConflict());
        putItem(outsider, "/api/players", player, player("Meins", team, "2026-11-12T19:00:00Z"))
                .andExpect(status().isForbidden());
        putItem(outsider, "/api/players", UUID.randomUUID(), player("Neu", team, "2026-11-12T19:00:00Z"))
                .andExpect(status().isForbidden());
        putItem(outsider, "/api/scouting-recordings", UUID.randomUUID(),
                recording(player, null, "2026-11-12T19:00:00Z"))
                .andExpect(status().isBadRequest());
        putItem(outsider, "/api/player-notes", UUID.randomUUID(),
                note(UUID.randomUUID(), game, null, "2026-11-12T19:00:00Z"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void privateItemsStayPrivateWithinATeam() throws Exception {
        String owner = bearer(register());
        String member = bearer(register());
        team(owner, member);
        UUID player = UUID.randomUUID();
        putItem(owner, "/api/players", player, player("Privat", null, "2026-11-12T18:00:00Z"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.teamId").value(nullValue()));

        mockMvc.perform(get("/api/players").header("Authorization", member))
                .andExpect(jsonPath("$.players.length()").value(0));
        putItem(member, "/api/players", player, player("Meins", null, "2026-11-12T19:00:00Z"))
                .andExpect(status().isConflict());
        putItem(member, "/api/games", UUID.randomUUID(), game(player, null, "2026-11-12T18:00:00Z"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void movesItemsBetweenTheCreatorAndTeams() throws Exception {
        String owner = bearer(register());
        String member = bearer(register());
        UUID team = team(owner, member);
        UUID otherTeam = team(owner);
        UUID player = UUID.randomUUID();
        putItem(owner, "/api/players", player, player("Gegner", null, "2026-11-12T18:00:00Z"))
                .andExpect(status().isOk());

        // Only the creator shares a private item.
        putItem(member, "/api/players", player, player("Gegner", team, "2026-11-12T19:00:00Z"))
                .andExpect(status().isConflict());
        putItem(owner, "/api/players", player, player("Gegner", team, "2026-11-12T19:00:00Z"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.teamId").value(team.toString()));

        // Into another team only for members of both teams.
        putItem(member, "/api/players", player, player("Gegner", otherTeam, "2026-11-12T20:00:00Z"))
                .andExpect(status().isForbidden());

        // Any member hands it back to its creator, who is then the only one to see it.
        putItem(member, "/api/players", player, player("Gegner", null, "2026-11-12T20:00:00Z"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.teamId").value(nullValue()));
        mockMvc.perform(get("/api/players").header("Authorization", member))
                .andExpect(jsonPath("$.players.length()").value(0));
        mockMvc.perform(get("/api/players").header("Authorization", owner))
                .andExpect(jsonPath("$.players.length()").value(1))
                .andExpect(jsonPath("$.players[0].teamId").value(nullValue()));
        putItem(member, "/api/players", player, player("Gegner", null, "2026-11-12T21:00:00Z"))
                .andExpect(status().isConflict());

        putItem(owner, "/api/players", player, player("Gegner", otherTeam, "2026-11-12T21:00:00Z"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.teamId").value(otherTeam.toString()));
    }

    @Test
    void removedMembersLoseAccessButTheirItemsStayWithTheTeam() throws Exception {
        String owner = bearer(register());
        String member = bearer(register());
        UUID team = team(owner, member);
        UUID player = UUID.randomUUID();
        putItem(member, "/api/players", player, player("Gegner", team, "2026-11-12T18:00:00Z"))
                .andExpect(status().isOk());

        removeMember(owner, team, userId(member)).andExpect(status().isNoContent());

        mockMvc.perform(get("/api/players").header("Authorization", member))
                .andExpect(jsonPath("$.players.length()").value(0));
        putItem(member, "/api/players", player, player("Gegner", null, "2026-11-12T19:00:00Z"))
                .andExpect(status().isConflict());
        putItem(member, "/api/players", player, player("Gegner", team, "2026-11-12T19:00:00Z"))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/players").header("Authorization", owner))
                .andExpect(jsonPath("$.players.length()").value(1))
                .andExpect(jsonPath("$.players[0].teamId").value(team.toString()));
    }

    @Test
    void deletesTheTeamWhenTheOwnerLeavesLastAndHandsItsItemsBack() throws Exception {
        String owner = bearer(register());
        String member = bearer(register());
        UUID team = team(owner, member);
        UUID game = UUID.randomUUID();
        putItem(owner, "/api/games", game, game(null, team, "2026-11-12T18:00:00Z"))
                .andExpect(status().isOk());
        putItem(member, "/api/players", UUID.randomUUID(), player("Gegner", team, "2026-11-12T18:00:00Z"))
                .andExpect(status().isOk());
        String initial = mockMvc.perform(get("/api/games").header("Authorization", owner))
                .andReturn().getResponse().getContentAsString();
        String cursor = JsonPath.read(initial, "$.serverTime");

        removeMember(member, team, userId(member)).andExpect(status().isNoContent());
        removeMember(owner, team, userId(owner)).andExpect(status().isNoContent());
        mockMvc.perform(get("/api/teams").header("Authorization", owner))
                .andExpect(jsonPath("$.length()").value(0));

        // Each item goes back to its creator, whose devices pull the change.
        mockMvc.perform(get("/api/games").param("since", cursor).header("Authorization", owner))
                .andExpect(jsonPath("$.games.length()").value(1))
                .andExpect(jsonPath("$.games[0].teamId").value(nullValue()));
        mockMvc.perform(get("/api/players").header("Authorization", owner))
                .andExpect(jsonPath("$.players.length()").value(0));
        mockMvc.perform(get("/api/players").header("Authorization", member))
                .andExpect(jsonPath("$.players.length()").value(1))
                .andExpect(jsonPath("$.players[0].teamId").value(nullValue()));
    }

    private ResultActions createTeam(String bearer, String name) throws Exception {
        return mockMvc.perform(post("/api/teams")
                .header("Authorization", bearer)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"name": "%s"}
                        """.formatted(name)));
    }

    private ResultActions join(String bearer, String code) throws Exception {
        return mockMvc.perform(post("/api/teams/join")
                .header("Authorization", bearer)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"code": "%s"}
                        """.formatted(code)));
    }

    private ResultActions removeMember(String bearer, UUID team, long userId) throws Exception {
        return mockMvc.perform(delete("/api/teams/{id}/members/{userId}", team, userId)
                .header("Authorization", bearer));
    }

    /** A new team of the owner that the members joined. */
    private UUID team(String owner, String... members) throws Exception {
        String body = createTeam(owner, "Team")
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        for (String member : members) {
            join(member, JsonPath.read(body, "$.joinCode")).andExpect(status().isOk());
        }
        return UUID.fromString(JsonPath.read(body, "$.id"));
    }

    private ResultActions putItem(String bearer, String collection, UUID id, String body) throws Exception {
        return mockMvc.perform(put(collection + "/{id}", id)
                .header("Authorization", bearer)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body));
    }

    private static String player(String name, UUID team, String updatedAt) {
        return """
                {"name": "%s", "position": "attack", "teamId": %s, "createdAt": "2026-11-12T17:00:00Z",
                 "updatedAt": "%s", "deleted": false}
                """.formatted(name, uuid(team), updatedAt);
    }

    private static String recording(UUID player, UUID team, String updatedAt) {
        return """
                {"playerId": %s, "teamId": %s, "title": "gegner.mp4", "team": "away",
                 "savedAt": "2026-11-12T18:00:00Z", "data": "{}", "updatedAt": "%s", "deleted": false}
                """.formatted(uuid(player), uuid(team), updatedAt);
    }

    private static String game(UUID homeAttack, UUID team, String updatedAt) {
        return """
                {"title": "Liga", "playedAt": "2026-11-12T17:30:00Z", "format": "2v2", "homeAttackId": %s,
                 "homeDefenseId": null, "awayAttackId": null, "awayDefenseId": null, "teamId": %s,
                 "scoreHome": 5, "scoreAway": 3, "data": "{}", "updatedAt": "%s", "deleted": false}
                """.formatted(uuid(homeAttack), uuid(team), updatedAt);
    }

    private static String note(UUID player, UUID game, UUID team, String updatedAt) {
        return """
                {"playerId": %s, "gameId": %s, "teamId": %s, "kind": "strength", "area": "pass",
                 "text": "Sicheres Passspiel", "source": "manual", "createdAt": "2026-11-12T17:00:00Z",
                 "updatedAt": "%s", "deleted": false}
                """.formatted(uuid(player), uuid(game), uuid(team), updatedAt);
    }

    /** An optional id as a JSON value. */
    private static String uuid(UUID id) {
        return id == null ? "null" : "\"" + id + "\"";
    }

    private String register() throws Exception {
        String email = "teams-" + UUID.randomUUID() + "@example.test";
        mockMvc.perform(post("/api/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email": "%s", "password": "secret-password", "displayName": "Teamspieler"}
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

    private long userId(String bearer) throws Exception {
        String body = mockMvc.perform(get("/api/me").header("Authorization", bearer))
                .andReturn().getResponse().getContentAsString();
        return JsonPath.<Number>read(body, "$.id").longValue();
    }
}
