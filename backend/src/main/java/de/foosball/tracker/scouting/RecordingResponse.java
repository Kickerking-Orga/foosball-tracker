package de.foosball.tracker.scouting;

import java.time.Instant;
import java.util.UUID;

public record RecordingResponse(
        UUID id,
        UUID playerId,
        UUID teamId,
        String title,
        String team,
        Instant savedAt,
        String data,
        Instant updatedAt,
        boolean deleted) {

    static RecordingResponse from(ScoutingRecording recording) {
        return new RecordingResponse(
                recording.id(), recording.playerId(), recording.teamId(), recording.title(), recording.team(),
                recording.savedAt(), recording.data(), recording.updatedAt(), recording.deleted());
    }
}
