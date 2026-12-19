package de.foosball.tracker.games;

import de.foosball.tracker.teams.Shareable;
import java.time.Instant;
import java.util.UUID;
import org.springframework.data.annotation.Id;
import org.springframework.data.relational.core.mapping.Column;
import org.springframework.data.relational.core.mapping.Table;

/**
 * A strength or weakness of a scouted player.
 *
 * @param userId     creator of the note
 * @param teamId     team that shares the note, null while it is private to its creator
 * @param gameId     game the note was taken in, null if it is not tied to a game
 * @param kind       "strength" or "weakness"
 * @param source     "manual" (written by hand) or "auto" (derived by the app)
 * @param insightKey the derived insight an "auto" note stands for
 */
@Table("player_note")
public record PlayerNote(
        @Id UUID id,
        Long userId,
        UUID teamId,
        UUID playerId,
        UUID gameId,
        @Column("note_kind") String kind,
        String area,
        @Column("note_text") String text,
        @Column("note_source") String source,
        String insightKey,
        Instant createdAt,
        boolean deleted,
        Instant updatedAt,
        Instant serverModifiedAt) implements Shareable {
}
