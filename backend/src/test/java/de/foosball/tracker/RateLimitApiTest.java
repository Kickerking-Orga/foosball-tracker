package de.foosball.tracker;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

/** The limits per address, with small values; every test sends from its own addresses. */
@SpringBootTest(properties = {
        "app.limits.register-per-address.attempts=3",
        "app.limits.join-per-address.attempts=15",
})
@AutoConfigureMockMvc
@ActiveProfiles("test")
class RateLimitApiTest {

    private static final AtomicInteger NEXT_ADDRESS = new AtomicInteger(1);

    @Autowired
    private MockMvc mockMvc;

    @Test
    void limitsRegistrationsPerAddress() throws Exception {
        RequestPostProcessor address = newAddress();
        for (int i = 0; i < 3; i++) {
            register(address).andExpect(status().isCreated());
        }
        register(address)
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists("Retry-After"));
        register(newAddress()).andExpect(status().isCreated());
    }

    @Test
    void refusesJoiningForAWhileAfterTooManyWrongCodes() throws Exception {
        String owner = bearer(newAddress());
        String code = JsonPath.read(mockMvc.perform(post("/api/teams")
                        .header("Authorization", owner)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"name": "Kickerfreunde"}
                                """))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString(), "$.joinCode");

        RequestPostProcessor address = newAddress();
        String guesser = bearer(newAddress());
        for (int i = 0; i < 10; i++) {
            join(guesser, "WRONGCODE" + i, address).andExpect(status().isNotFound());
        }
        // Also with the right code: the account has used up its tries.
        join(guesser, code, address).andExpect(status().isTooManyRequests());

        // Another account from the same address still has tries left, until the address is used up.
        String other = bearer(newAddress());
        for (int i = 0; i < 5; i++) {
            join(other, "WRONGCODE" + i, address).andExpect(status().isNotFound());
        }
        join(other, code, address).andExpect(status().isTooManyRequests());
        join(other, code, newAddress())
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("Kickerfreunde"));
    }

    private ResultActions join(String bearer, String code, RequestPostProcessor address) throws Exception {
        return mockMvc.perform(post("/api/teams/join")
                .with(address)
                .header("Authorization", bearer)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"code": "%s"}
                        """.formatted(code)));
    }

    private ResultActions register(RequestPostProcessor address) throws Exception {
        return register(address, "limit-" + UUID.randomUUID() + "@example.test");
    }

    private ResultActions register(RequestPostProcessor address, String email) throws Exception {
        return mockMvc.perform(post("/api/auth/register")
                .with(address)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"email": "%s", "password": "secret-password", "displayName": "Spieler"}
                        """.formatted(email)));
    }

    /** Registers a new account from the address and returns its bearer token. */
    private String bearer(RequestPostProcessor address) throws Exception {
        String body = register(address).andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        return "Bearer " + JsonPath.read(body, "$.token");
    }

    private static RequestPostProcessor newAddress() {
        String address = "10.0.0." + NEXT_ADDRESS.getAndIncrement();
        return request -> {
            request.setRemoteAddr(address);
            return request;
        };
    }
}
