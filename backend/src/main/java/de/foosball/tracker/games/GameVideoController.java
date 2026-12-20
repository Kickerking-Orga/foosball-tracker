package de.foosball.tracker.games;

import static org.springframework.http.HttpStatus.*;

import de.foosball.tracker.auth.TokenService;
import de.foosball.tracker.config.WebDavProperties;
import de.foosball.tracker.teams.TeamAccess;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Base64;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Explicit backup, separate from metadata sync. Team membership alone never grants access to video. */
@RestController
@RequestMapping("/api/games/{id}/video")
public class GameVideoController {
    private final GameRepository games;
    private final TeamAccess access;
    private final WebDavProperties dav;
    private final HttpClient client = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10)).followRedirects(HttpClient.Redirect.NEVER).build();

    public GameVideoController(GameRepository games, TeamAccess access, WebDavProperties dav) {
        this.games = games;
        this.access = access;
        this.dav = dav;
    }

    @GetMapping("/enabled")
    public boolean enabled(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        Long user = TokenService.userId(jwt);
        return dav.enabledFor(user) && owns(user, id);
    }

    private boolean owns(Long user, UUID id) {
        return games.findById(id).filter(g -> !g.deleted() && user.equals(g.userId()) && access.canAccess(user,g)).isPresent();
    }

    private HttpRequest.Builder request(Jwt jwt, UUID id) {
        Long user = TokenService.userId(jwt);
        if (!dav.enabledFor(user)) throw new ResponseStatusException(SERVICE_UNAVAILABLE);
        if (!owns(user,id)) throw new ResponseStatusException(NOT_FOUND);
        String folder = dav.folder().toASCIIString();
        URI uri = URI.create(folder + (folder.endsWith("/") ? "" : "/") + user + "-" + id + ".video");
        String credentials = dav.username() + ":" + dav.password();
        return HttpRequest.newBuilder(uri).timeout(Duration.ofMinutes(15))
                .header("Authorization", "Basic " + Base64.getEncoder().encodeToString(credentials.getBytes(StandardCharsets.UTF_8)));
    }

    @PutMapping
    @ResponseStatus(NO_CONTENT)
    public void backup(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, HttpServletRequest upload) throws IOException {
        var builder = request(jwt,id);
        long bytes = upload.getContentLengthLong();
        if (bytes <= 0) throw new ResponseStatusException(LENGTH_REQUIRED);
        if (bytes > dav.maxBytes()) throw new ResponseStatusException(CONTENT_TOO_LARGE);
        String mime = upload.getContentType();
        if (mime == null || !mime.startsWith("video/")) throw new ResponseStatusException(UNSUPPORTED_MEDIA_TYPE);
        // Keep RAM usage independent of the upload size. Never overwrite an existing backup.
        InputStream input = upload.getInputStream();
        var body = HttpRequest.BodyPublishers.fromPublisher(HttpRequest.BodyPublishers.ofInputStream(() -> input), bytes);
        var put = builder.header("Content-Type","application/octet-stream")
                .header("If-None-Match","*").PUT(body).build();
        send(put, HttpResponse.BodyHandlers.discarding());
    }

    @GetMapping
    public void restore(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, HttpServletResponse response) throws IOException {
        var get = request(jwt,id).GET().build();
        var result = send(get, HttpResponse.BodyHandlers.ofInputStream());
        try (var body = result.body()) {
            long length = result.headers().firstValueAsLong("Content-Length").orElse(-1);
            if (length > dav.maxBytes()) throw new ResponseStatusException(CONTENT_TOO_LARGE);
            if (length >= 0) response.setContentLengthLong(length);
            response.setContentType("application/octet-stream");
            response.setHeader("Content-Disposition", "attachment");
            response.setHeader("Cache-Control", "private, no-store");
            byte[] buffer = new byte[65536];
            long total = 0;
            for (int n; (n = body.read(buffer)) != -1;) {
                if ((total += n) > dav.maxBytes()) throw new IOException("Backup too large");
                response.getOutputStream().write(buffer, 0, n);
            }
        }
    }

    private <T> HttpResponse<T> send(HttpRequest request, HttpResponse.BodyHandler<T> handler) {
        try {
            HttpResponse<T> result = client.send(request,handler);
            int status = result.statusCode();
            if (status >= 200 && status <= 204) return result;
            if (result.body() instanceof InputStream body) body.close();
            throw new ResponseStatusException(status == 404 ? NOT_FOUND : status == 412 ? CONFLICT : BAD_GATEWAY);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(SERVICE_UNAVAILABLE);
        } catch (IOException failure) {
            throw new ResponseStatusException(BAD_GATEWAY);
        }
    }
}
