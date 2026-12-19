package de.foosball.tracker.scouting;

import java.time.Instant;
import java.util.List;

/**
 * Changed players since the requested cursor.
 *
 * @param serverTime cursor for the next pull
 */
public record PlayerSyncResponse(Instant serverTime, List<PlayerResponse> players) {
}
