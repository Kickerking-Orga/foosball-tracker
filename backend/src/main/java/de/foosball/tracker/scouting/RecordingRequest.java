package de.foosball.tracker.scouting;

import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.UUID;

/**
 * Full state of a recording as stored on the device.
 *
 * @param teamId team to share the recording with, null for a private recording
 * @param title  like the data, it may be empty for a tombstone
 * @param data   the raw counts as a JSON object in a string; a tombstone sends "{}"
 */
public record RecordingRequest(
        UUID playerId,
        UUID teamId,
        @NotNull @Size(max = 200) String title,
        @NotNull @Pattern(regexp = "home|away") String team,
        @NotNull Instant savedAt,
        @NotNull @Size(max = RecordingRequest.MAX_DATA_LENGTH) String data,
        @NotNull Instant updatedAt,
        boolean deleted) {

    /** A recording of a whole match stays far below this. */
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
