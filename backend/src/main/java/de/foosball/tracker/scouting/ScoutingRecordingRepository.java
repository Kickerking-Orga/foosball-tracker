package de.foosball.tracker.scouting;

import de.foosball.tracker.teams.TeamAccess;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jdbc.repository.query.Query;
import org.springframework.data.repository.ListCrudRepository;

/** Visible to a user are their own private items and all items of their teams, see {@link TeamAccess}. */
public interface ScoutingRecordingRepository extends ListCrudRepository<ScoutingRecording, UUID> {

    @Query("SELECT * FROM scouting_recording WHERE " + TeamAccess.VISIBLE_TO_USER + " AND deleted = FALSE")
    List<ScoutingRecording> findVisibleAndDeletedFalse(Long userId);

    /** Includes tombstones, so devices learn about deletions. */
    @Query("SELECT * FROM scouting_recording WHERE " + TeamAccess.VISIBLE_TO_USER
            + " AND server_modified_at > :since")
    List<ScoutingRecording> findVisibleAndServerModifiedAtAfter(Long userId, Instant since);
}
