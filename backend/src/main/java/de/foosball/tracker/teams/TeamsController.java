package de.foosball.tracker.teams;

import de.foosball.tracker.auth.TokenService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * Teams of the logged-in user. The players, recordings, games and notes of a team travel with the
 * existing sync API, marked with the team's id.
 */
@RestController
@RequestMapping("/api/teams")
public class TeamsController {

    private final TeamsService service;

    public TeamsController(TeamsService service) {
        this.service = service;
    }

    @GetMapping
    public List<TeamResponse> teams(@AuthenticationPrincipal Jwt jwt) {
        return service.teams(TokenService.userId(jwt));
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public TeamResponse create(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody TeamRequest request) {
        return service.create(TokenService.userId(jwt), request);
    }

    @PostMapping("/join")
    public TeamResponse join(
            @AuthenticationPrincipal Jwt jwt, @Valid @RequestBody JoinRequest request, HttpServletRequest http) {
        return service.join(TokenService.userId(jwt), request, http.getRemoteAddr());
    }

    @PostMapping("/{id}/code")
    public TeamResponse regenerateJoinCode(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        return service.regenerateJoinCode(TokenService.userId(jwt), id);
    }

    @DeleteMapping("/{id}/members/{userId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void removeMember(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @PathVariable Long userId) {
        service.removeMember(TokenService.userId(jwt), id, userId);
    }
}
