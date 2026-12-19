package de.foosball.tracker.scouting;

import de.foosball.tracker.teams.Shareable;
import java.time.Instant;
import java.util.UUID;
import org.springframework.data.annotation.Id;
import org.springframework.data.relational.core.mapping.Column;
import org.springframework.data.relational.core.mapping.Table;

/**
 * A scouted player, e.g. an opponent, as synced from the devices.
 *
 * @param userId           creator of the player
 * @param teamId           team that shares the player, null while it is private to its creator
 * @param position         "attack" (5-man and 3-man rod) or "defense" (goalie and 2-man rod)
 * @param updatedAt        client edit time, decides which version wins
 * @param serverModifiedAt server write time, the cursor for pulling changes
 */
@Table("scouted_player")
public record ScoutedPlayer(
        @Id UUID id,
        Long userId,
        UUID teamId,
        String name,
        @Column("player_position") String position,
        Instant createdAt,
        boolean deleted,
        Instant updatedAt,
        Instant serverModifiedAt) implements Shareable {
}
