package de.foosball.tracker.games;

import java.time.Instant;
import java.util.UUID;

public record GameResponse(
        UUID id,
        String title,
        Instant playedAt,
        String format,
        UUID homeAttackId,
        UUID homeDefenseId,
        UUID awayAttackId,
        UUID awayDefenseId,
        UUID teamId,
        int scoreHome,
        int scoreAway,
        String data,
        Instant updatedAt,
        boolean deleted) {

    static GameResponse from(Game game) {
        return new GameResponse(
                game.id(), game.title(), game.playedAt(), game.format(), game.homeAttackId(), game.homeDefenseId(),
                game.awayAttackId(), game.awayDefenseId(), game.teamId(), game.scoreHome(), game.scoreAway(),
                game.data(), game.updatedAt(), game.deleted());
    }
}
