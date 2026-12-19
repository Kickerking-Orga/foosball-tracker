package de.foosball.tracker.games;

import java.time.Instant;
import java.util.UUID;

public record NoteResponse(
        UUID id,
        UUID playerId,
        UUID gameId,
        UUID teamId,
        String kind,
        String area,
        String text,
        String source,
        String insightKey,
        Instant createdAt,
        Instant updatedAt,
        boolean deleted) {

    static NoteResponse from(PlayerNote note) {
        return new NoteResponse(
                note.id(), note.playerId(), note.gameId(), note.teamId(), note.kind(), note.area(), note.text(),
                note.source(), note.insightKey(), note.createdAt(), note.updatedAt(), note.deleted());
    }
}
