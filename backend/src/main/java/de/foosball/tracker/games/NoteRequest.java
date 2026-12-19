package de.foosball.tracker.games;

import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.UUID;

/**
 * Full state of a player note as stored on the device.
 *
 * @param teamId team to share the note with, null for a private note
 * @param area   what the note is about; like the text, it may be empty for a tombstone
 */
public record NoteRequest(
        @NotNull UUID playerId,
        UUID gameId,
        UUID teamId,
        @NotNull @Pattern(regexp = "strength|weakness") String kind,
        @NotNull @Size(max = 40) String area,
        @NotNull @Size(max = 500) String text,
        @NotNull @Pattern(regexp = "manual|auto") String source,
        @Size(max = 80) String insightKey,
        @NotNull Instant createdAt,
        @NotNull Instant updatedAt,
        boolean deleted) {

    /** Tombstones only need to carry the deletion, not the content. */
    @AssertTrue(message = "area and text must not be blank")
    boolean isContentPresent() {
        return deleted || area == null || text == null || (!area.isBlank() && !text.isBlank());
    }
}
