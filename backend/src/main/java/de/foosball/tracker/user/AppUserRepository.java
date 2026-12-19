package de.foosball.tracker.user;

import java.util.Optional;
import org.springframework.data.jdbc.repository.query.Modifying;
import org.springframework.data.jdbc.repository.query.Query;
import org.springframework.data.repository.ListCrudRepository;

public interface AppUserRepository extends ListCrudRepository<AppUser, Long> {

    /** Emails are stored lower-cased, so callers must normalize before looking up. */
    Optional<AppUser> findByEmail(String email);

    boolean existsByEmail(String email);

    /** Makes every token issued so far invalid. */
    @Modifying
    @Query("UPDATE app_user SET token_version = token_version + 1 WHERE id = :id")
    void revokeTokens(Long id);
}
