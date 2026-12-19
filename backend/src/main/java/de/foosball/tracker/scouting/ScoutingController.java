package de.foosball.tracker.scouting;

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
 * Sync API for scouted players and their recordings: devices push full items with PUT (deletions
 * as tombstones) and pull changes with GET {@code ?since=<serverTime>}.
 */
@RestController
@RequestMapping("/api")
public class ScoutingController {

    private final ScoutingService service;

    public ScoutingController(ScoutingService service) {
        this.service = service;
    }

    @GetMapping("/players")
    public PlayerSyncResponse players(
            @AuthenticationPrincipal Jwt jwt, @RequestParam(required = false) Instant since) {
        return service.playerChanges(TokenService.userId(jwt), since);
    }

    @PutMapping("/players/{id}")
    public PlayerResponse upsertPlayer(
            @AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @Valid @RequestBody PlayerRequest request) {
        return service.upsertPlayer(TokenService.userId(jwt), id, request);
    }

    @GetMapping("/scouting-recordings")
    public RecordingSyncResponse recordings(
            @AuthenticationPrincipal Jwt jwt, @RequestParam(required = false) Instant since) {
        return service.recordingChanges(TokenService.userId(jwt), since);
    }

    @PutMapping("/scouting-recordings/{id}")
    public RecordingResponse upsertRecording(
            @AuthenticationPrincipal Jwt jwt,
            @PathVariable UUID id,
            @Valid @RequestBody RecordingRequest request) {
        return service.upsertRecording(TokenService.userId(jwt), id, request);
    }
}
