package de.foosball.tracker.games;

import java.time.Instant;
import java.util.List;

/**
 * Changed player notes since the requested cursor.
 *
 * @param serverTime cursor for the next pull
 */
public record NoteSyncResponse(Instant serverTime, List<NoteResponse> notes) {
}
