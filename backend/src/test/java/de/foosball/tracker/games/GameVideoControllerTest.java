package de.foosball.tracker.games;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.sun.net.httpserver.HttpServer;
import de.foosball.tracker.config.WebDavProperties;
import de.foosball.tracker.teams.TeamAccess;
import java.net.InetSocketAddress;
import java.net.URI;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.*;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.server.ResponseStatusException;

class GameVideoControllerTest {
    private final UUID id = UUID.randomUUID();
    private final Jwt jwt = Jwt.withTokenValue("fixture").header("alg","none").subject("2").build();
    private final GameRepository games = mock(GameRepository.class);
    private final TeamAccess access = mock(TeamAccess.class);
    private final Game game = mock(Game.class);
    private final MockHttpServletRequest upload = new MockHttpServletRequest();
    private GameVideoController api;
    private HttpServer server;
    private final AtomicReference<byte[]> file = new AtomicReference<>();

    @BeforeEach void setUp() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.createContext("/videos/2-"+id+".video", exchange -> {
            try(exchange) {
                if (!"Basic YTpi".equals(exchange.getRequestHeaders().getFirst("Authorization"))) {
                    exchange.sendResponseHeaders(401,-1);
                } else if (exchange.getRequestMethod().equals("PUT")) {
                    if (!"*".equals(exchange.getRequestHeaders().getFirst("If-None-Match"))) {
                        exchange.sendResponseHeaders(400,-1);
                    } else {
                        boolean created=file.compareAndSet(null,exchange.getRequestBody().readAllBytes());
                        exchange.sendResponseHeaders(created ? 201 : 412,-1);
                    }
                } else if (file.get()==null) exchange.sendResponseHeaders(404,-1);
                else {
                    exchange.sendResponseHeaders(200,file.get().length);
                    exchange.getResponseBody().write(file.get());
                }
            }
        });
        server.start();
        var uri=URI.create("http://127.0.0.1:"+server.getAddress().getPort()+"/videos");
        api=new GameVideoController(games,access,new WebDavProperties(uri,"a","b", Set.of(2L),1024));
        when(games.findById(id)).thenReturn(Optional.of(game));
        when(game.userId()).thenReturn(2L);
        when(access.canAccess(2L,game)).thenReturn(true);
        upload.setContentType("video/webm");
        upload.setContent(new byte[]{1,2,3,4});
    }

    @AfterEach void tearDown(){server.stop(0);}

    @Test void streamsBothWaysAndProtectsExistingBackups() throws Exception {
        assertTrue(api.enabled(jwt,id));
        api.backup(jwt,id,upload);
        var duplicate = new MockHttpServletRequest();
        duplicate.setContentType("video/webm");
        duplicate.setContent(new byte[]{5,6,7,8});
        assertEquals(409,assertThrows(ResponseStatusException.class,()->api.backup(jwt,id,duplicate)).getStatusCode().value());
        var response=new MockHttpServletResponse();
        api.restore(jwt,id,response);
        assertArrayEquals(upload.getContentAsByteArray(),response.getContentAsByteArray());
        assertEquals("private, no-store",response.getHeader("Cache-Control"));
    }

    @Test void restrictsSizeAndOwnerEvenForSharedGames() {
        upload.setContent(new byte[1025]);
        assertEquals(413,assertThrows(ResponseStatusException.class,()->api.backup(jwt,id,upload)).getStatusCode().value());
        when(game.userId()).thenReturn(5L);
        assertFalse(api.enabled(jwt,id));
        assertEquals(404,assertThrows(ResponseStatusException.class,()->api.restore(jwt,id,new MockHttpServletResponse())).getStatusCode().value());
        assertNull(file.get());
    }

    @Test void disabledUnlessExplicitlyConfigured() {
        var off = new GameVideoController(games,access,new WebDavProperties(null,null,null,null,1024));
        assertFalse(off.enabled(jwt,id));
        assertEquals(503,assertThrows(ResponseStatusException.class,()->off.backup(jwt,id,upload)).getStatusCode().value());
    }
}
