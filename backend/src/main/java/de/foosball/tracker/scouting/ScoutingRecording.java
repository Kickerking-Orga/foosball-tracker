package de.foosball.tracker.scouting;

import de.foosball.tracker.teams.Shareable;
import java.time.Instant;
import java.util.UUID;
import org.springframework.data.annotation.Id;
import org.springframework.data.relational.core.mapping.Table;

/**
 * One scouted video or live session.
 *
 * @param userId   creator of the recording
 * @param teamId   team that shares the recording, null while it is private to its creator
 * @param playerId null until the recording is assigned to a player
 * @param team     side the player played on: "home" or "away"
 * @param data     the raw counts as JSON; only the app evaluates them
 */
@Table("scouting_recording")
public record ScoutingRecording(
        @Id UUID id,
        Long userId,
        UUID teamId,
        UUID playerId,
        String title,
        String team,
        Instant savedAt,
        String data,
        boolean deleted,
        Instant updatedAt,
        Instant serverModifiedAt) implements Shareable {
}
