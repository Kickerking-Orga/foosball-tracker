package de.foosball.tracker.games;

import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.UUID;

/**
 * Full state of a game as stored on the device.
 *
 * @param teamId team to share the game with, null for a private game
 * @param title  like the data, it may be empty for a tombstone
 * @param data   the details as a JSON object in a string; a tombstone sends "{}"
 */
public record GameRequest(
        @NotNull @Size(max = 200) String title,
        @NotNull Instant playedAt,
        @NotNull @Pattern(regexp = "2v2|1v1") String format,
        UUID homeAttackId,
        UUID homeDefenseId,
        UUID awayAttackId,
        UUID awayDefenseId,
        UUID teamId,
        @Min(0) @Max(99) int scoreHome,
        @Min(0) @Max(99) int scoreAway,
        @NotNull @Size(max = GameRequest.MAX_DATA_LENGTH) String data,
        @NotNull Instant updatedAt,
        boolean deleted) {

    /** Same limit as for a recording; a single game stays far below this. */
    static final int MAX_DATA_LENGTH = 500_000;

    @AssertTrue(message = "title must not be blank")
    boolean isTitlePresent() {
        return deleted || title == null || !title.isBlank();
    }

    @AssertTrue(message = "data must be a JSON object")
    boolean isDataAnObject() {
        if (data == null) {
            return true;
        }
        String trimmed = data.strip();
        return trimmed.startsWith("{") && trimmed.endsWith("}");
    }
}
