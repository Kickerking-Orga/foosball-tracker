package de.foosball.tracker.scouting;

import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.UUID;

/**
 * Full state of a player as stored on the device.
 *
 * @param teamId team to share the player with, null for a private player
 * @param name   name or initials; empty for a tombstone, which keeps nothing about the player
 */
public record PlayerRequest(
        @NotNull @Size(max = 60) String name,
        @NotNull @Pattern(regexp = "attack|defense") String position,
        UUID teamId,
        @NotNull Instant createdAt,
        @NotNull Instant updatedAt,
        boolean deleted) {

    @AssertTrue(message = "name must not be blank")
    boolean isNamePresent() {
        return deleted || name == null || !name.isBlank();
    }
}
