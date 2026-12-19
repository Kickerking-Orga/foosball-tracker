package de.foosball.tracker;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class AuthApiTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private JwtEncoder jwtEncoder;

    @Test
    void logsOutEverywhere() throws Exception {
        String email = register();
        String first = bearer(email);
        String second = bearer(email);
        mockMvc.perform(get("/api/me").header("Authorization", first)).andExpect(status().isOk());

        mockMvc.perform(post("/api/auth/logout-everywhere").header("Authorization", first))
                .andExpect(status().isNoContent());

        mockMvc.perform(get("/api/me").header("Authorization", first)).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/me").header("Authorization", second)).andExpect(status().isUnauthorized());
        // Logging in again gives a token that works.
        mockMvc.perform(get("/api/me").header("Authorization", bearer(email))).andExpect(status().isOk());
    }

    @Test
    void rejectsTokensOfAnotherIssuer() throws Exception {
        String email = register();
        String body = mockMvc.perform(get("/api/me").header("Authorization", bearer(email)))
                .andReturn().getResponse().getContentAsString();
        long id = JsonPath.<Number>read(body, "$.id").longValue();
        Instant now = Instant.now();
        JwtClaimsSet claims = JwtClaimsSet.builder()
                .issuer("someone-else")
                .issuedAt(now)
                .expiresAt(now.plus(1, ChronoUnit.HOURS))
                .subject(Long.toString(id))
                .claim("ver", 0)
                .build();
        String token = jwtEncoder.encode(
                JwtEncoderParameters.from(JwsHeader.with(MacAlgorithm.HS256).build(), claims)).getTokenValue();

        mockMvc.perform(get("/api/me").header("Authorization", "Bearer " + token))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void refusesLoginsForAWhileAfterTooManyWrongPasswords() throws Exception {
        String email = register();
        for (int i = 0; i < 10; i++) {
            login(email, "wrong-password").andExpect(status().isUnauthorized());
        }

        // Also with the right password, and with a hint when to try again.
        login(email, "secret-password")
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists("Retry-After"));
        // Unknown emails count the same, so the answer does not tell which emails exist.
        String unknown = "nobody-" + UUID.randomUUID() + "@example.test";
        for (int i = 0; i < 10; i++) {
            login(unknown, "wrong-password").andExpect(status().isUnauthorized());
        }
        login(unknown, "wrong-password").andExpect(status().isTooManyRequests());
    }

    @Test
    void aSuccessfulLoginStartsCountingAfresh() throws Exception {
        String email = register();
        for (int i = 0; i < 9; i++) {
            login(email, "wrong-password").andExpect(status().isUnauthorized());
        }
        login(email, "secret-password").andExpect(status().isOk());
        for (int i = 0; i < 9; i++) {
            login(email, "wrong-password").andExpect(status().isUnauthorized());
        }
        login(email, "secret-password").andExpect(status().isOk());
    }

    private ResultActions login(String email, String password) throws Exception {
        return mockMvc.perform(post("/api/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"email": "%s", "password": "%s"}
                        """.formatted(email, password)));
    }

    private String register() throws Exception {
        String email = "auth-" + UUID.randomUUID() + "@example.test";
        mockMvc.perform(post("/api/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email": "%s", "password": "secret-password", "displayName": "Spieler"}
                                """.formatted(email)))
                .andExpect(status().isCreated());
        return email;
    }

    private String bearer(String email) throws Exception {
        String body = login(email, "secret-password").andReturn().getResponse().getContentAsString();
        return "Bearer " + JsonPath.read(body, "$.token");
    }
}
