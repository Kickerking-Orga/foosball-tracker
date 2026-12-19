package de.foosball.tracker.teams;

import java.time.Instant;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.data.annotation.Id;
import org.springframework.data.relational.core.mapping.MappedCollection;
import org.springframework.data.relational.core.mapping.Table;

/**
 * Accounts that share their players, recordings, games and notes.
 *
 * @param joinCode  lets others join; stored upper-case
 * @param createdBy the owner
 * @param members   everyone in the team, including the owner
 */
@Table("team")
public record Team(
        @Id UUID id,
        String name,
        String joinCode,
        Instant createdAt,
        Long createdBy,
        @MappedCollection(idColumn = "team_id") Set<TeamMember> members) {

    /** Empty if the user is not a member. */
    Optional<String> roleOf(Long userId) {
        return members.stream()
                .filter(member -> member.userId().equals(userId))
                .map(TeamMember::role)
                .findFirst();
    }

    boolean isOwner(Long userId) {
        return roleOf(userId).filter(TeamMember.OWNER::equals).isPresent();
    }
}
