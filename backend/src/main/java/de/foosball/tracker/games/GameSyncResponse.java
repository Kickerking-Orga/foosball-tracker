package de.foosball.tracker.games;

import java.time.Instant;
import java.util.List;

/**
 * Changed games since the requested cursor.
 *
 * @param serverTime cursor for the next pull
 */
public record GameSyncResponse(Instant serverTime, List<GameResponse> games) {
}
