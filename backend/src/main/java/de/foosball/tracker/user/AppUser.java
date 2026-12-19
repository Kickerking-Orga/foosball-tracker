package de.foosball.tracker.user;

import java.time.Instant;
import org.springframework.data.annotation.Id;
import org.springframework.data.relational.core.mapping.Table;

/**
 * @param tokenVersion goes into every token; raising it makes all tokens issued before invalid
 */
@Table("app_user")
public record AppUser(
        @Id Long id, String email, String passwordHash, String displayName, Instant createdAt, int tokenVersion) {

    public AppUser withId(Long id) {
        return new AppUser(id, email, passwordHash, displayName, createdAt, tokenVersion);
    }
}
