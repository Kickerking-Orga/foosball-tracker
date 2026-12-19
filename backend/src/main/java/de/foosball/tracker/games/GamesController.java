package de.foosball.tracker.games;

import de.foosball.tracker.auth.TokenService;
import jakarta.validation.Valid;
import java.time.Instant;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Sync API for games and player notes, like the scouting data: devices push full items with PUT
 * (deletions as tombstones) and pull changes with GET {@code ?since=<serverTime>}.
 */
@RestController
@RequestMapping("/api")
public class GamesController {

    private final GamesService service;

    public GamesController(GamesService service) {
        this.service = service;
    }

    @GetMapping("/games")
    public GameSyncResponse games(
            @AuthenticationPrincipal Jwt jwt, @RequestParam(required = false) Instant since) {
        return service.gameChanges(TokenService.userId(jwt), since);
    }

    @PutMapping("/games/{id}")
    public GameResponse upsertGame(
            @AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @Valid @RequestBody GameRequest request) {
        return service.upsertGame(TokenService.userId(jwt), id, request);
    }

    @GetMapping("/player-notes")
    public NoteSyncResponse notes(
            @AuthenticationPrincipal Jwt jwt, @RequestParam(required = false) Instant since) {
        return service.noteChanges(TokenService.userId(jwt), since);
    }

    @PutMapping("/player-notes/{id}")
    public NoteResponse upsertNote(
            @AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @Valid @RequestBody NoteRequest request) {
        return service.upsertNote(TokenService.userId(jwt), id, request);
    }
}
