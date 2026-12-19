package de.foosball.tracker.games;

import de.foosball.tracker.teams.Shareable;
import java.time.Instant;
import java.util.UUID;
import org.springframework.data.annotation.Id;
import org.springframework.data.relational.core.mapping.Column;
import org.springframework.data.relational.core.mapping.Table;

/**
 * One played game, as synced from the devices.
 *
 * @param userId       creator of the game
 * @param teamId       team that shares the game, null while it is private to its creator
 * @param format       "2v2" or "1v1"
 * @param homeAttackId scouted player on that side and position (like the other three), null if not assigned
 * @param data         the details of the game as JSON; only the app evaluates them
 */
@Table("game")
public record Game(
        @Id UUID id,
        Long userId,
        UUID teamId,
        String title,
        Instant playedAt,
        @Column("game_format") String format,
        UUID homeAttackId,
        UUID homeDefenseId,
        UUID awayAttackId,
        UUID awayDefenseId,
        int scoreHome,
        int scoreAway,
        String data,
        boolean deleted,
        Instant updatedAt,
        Instant serverModifiedAt) implements Shareable {
}
