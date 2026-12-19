package de.foosball.tracker.scouting;

import de.foosball.tracker.teams.TeamAccess;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jdbc.core.JdbcAggregateTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Sync of scouted players and recordings: the version with the newer client edit time wins,
 * deletions travel as tombstones. Items of a team are
 * read and written by all its members, see {@link TeamAccess}.
 */
@Service
public class ScoutingService {

    private final ScoutedPlayerRepository players;
    private final ScoutingRecordingRepository recordings;
    private final TeamAccess teamAccess;
    private final JdbcAggregateTemplate template;

    public ScoutingService(
            ScoutedPlayerRepository players,
            ScoutingRecordingRepository recordings,
            TeamAccess teamAccess,
            JdbcAggregateTemplate template) {
        this.players = players;
        this.recordings = recordings;
        this.teamAccess = teamAccess;
        this.template = template;
    }

    /**
     * All live players the user may see, or every change (including deletions) after {@code since}.
     * The server time is taken before reading so that concurrent writes show up in the next pull.
     */
    public PlayerSyncResponse playerChanges(Long userId, Instant since) {
        Instant serverTime = Instant.now();
        List<ScoutedPlayer> changed = since == null
                ? players.findVisibleAndDeletedFalse(userId)
                : players.findVisibleAndServerModifiedAtAfter(userId, since);
        return new PlayerSyncResponse(serverTime, changed.stream().map(PlayerResponse::from).toList());
    }

    public RecordingSyncResponse recordingChanges(Long userId, Instant since) {
        Instant serverTime = Instant.now();
        List<ScoutingRecording> changed = since == null
                ? recordings.findVisibleAndDeletedFalse(userId)
                : recordings.findVisibleAndServerModifiedAtAfter(userId, since);
        return new RecordingSyncResponse(serverTime, changed.stream().map(RecordingResponse::from).toList());
    }

    /**
     * Creates or replaces a player; the response is always the version the server keeps. The creator
     * stays the same when a teammate edits the player.
     */
    @Transactional
    public PlayerResponse upsertPlayer(Long userId, UUID id, PlayerRequest request) {
        teamAccess.requireMembership(userId, request.teamId());
        Optional<ScoutedPlayer> existing = players.findById(id);
        if (existing.isPresent()) {
            teamAccess.requireAccess(userId, existing.get());
            if (existing.get().updatedAt().isAfter(request.updatedAt())) {
                return PlayerResponse.from(existing.get());
            }
        }
        // A tombstone only carries the deletion: nothing about the player stays on the server.
        String name = request.deleted() ? "" : request.name().strip();
        ScoutedPlayer player = new ScoutedPlayer(
                id, existing.map(ScoutedPlayer::userId).orElse(userId), request.teamId(), name,
                request.position(), request.createdAt(), request.deleted(), request.updatedAt(), Instant.now());
        return PlayerResponse.from(existing.isPresent() ? template.update(player) : template.insert(player));
    }

    /**
     * Creates or replaces a recording; the response is always the version the server keeps. The creator
     * stays the same when a teammate edits the recording.
     */
    @Transactional
    public RecordingResponse upsertRecording(Long userId, UUID id, RecordingRequest request) {
        teamAccess.requireMembership(userId, request.teamId());
        Optional<ScoutingRecording> existing = recordings.findById(id);
        if (existing.isPresent()) {
            teamAccess.requireAccess(userId, existing.get());
            if (existing.get().updatedAt().isAfter(request.updatedAt())) {
                return RecordingResponse.from(existing.get());
            }
        }
        // A player the server does not know yet is fine (pushed later); one the user has no access to is not.
        if (request.playerId() != null) {
            players.findById(request.playerId())
                    .filter(player -> !teamAccess.canAccess(userId, player))
                    .ifPresent(player -> {
                        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown player");
                    });
        }
        // Tombstones only need to carry the deletion, not the counts, the title or the player.
        boolean deleted = request.deleted();
        ScoutingRecording recording = new ScoutingRecording(
                id, existing.map(ScoutingRecording::userId).orElse(userId), request.teamId(),
                deleted ? null : request.playerId(), deleted ? "" : request.title().strip(), request.team(),
                request.savedAt(), deleted ? "{}" : request.data(), deleted, request.updatedAt(), Instant.now());
        return RecordingResponse.from(
                existing.isPresent() ? template.update(recording) : template.insert(recording));
    }
}
