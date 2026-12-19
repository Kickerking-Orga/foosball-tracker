package de.foosball.tracker.scouting;

import java.time.Instant;
import java.util.List;

/**
 * Changed recordings since the requested cursor.
 *
 * @param serverTime cursor for the next pull
 */
public record RecordingSyncResponse(Instant serverTime, List<RecordingResponse> recordings) {
}
