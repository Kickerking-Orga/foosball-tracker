package de.foosball.tracker.scouting;

import java.time.Instant;
import java.util.UUID;

public record PlayerResponse(
        UUID id, String name, String position, UUID teamId, Instant createdAt, Instant updatedAt,
        boolean deleted) {

    static PlayerResponse from(ScoutedPlayer player) {
        return new PlayerResponse(
                player.id(), player.name(), player.position(), player.teamId(), player.createdAt(),
                player.updatedAt(), player.deleted());
    }
}
