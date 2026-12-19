package de.foosball.tracker.games;

import de.foosball.tracker.scouting.ScoutedPlayerRepository;
import de.foosball.tracker.teams.TeamAccess;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Stream;
import org.springframework.data.jdbc.core.JdbcAggregateTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Sync of games and player notes, with the same rules as the scouting data: the version with the
 * newer client edit time wins, deletions travel as tombstones. Items of a team are read and written by
 * all its members, see {@link TeamAccess}.
 */
@Service
public class GamesService {

    private final GameRepository games;
    private final PlayerNoteRepository notes;
    private final ScoutedPlayerRepository players;
    private final TeamAccess teamAccess;
    private final JdbcAggregateTemplate template;

    public GamesService(
            GameRepository games,
            PlayerNoteRepository notes,
            ScoutedPlayerRepository players,
            TeamAccess teamAccess,
            JdbcAggregateTemplate template) {
        this.games = games;
        this.notes = notes;
        this.players = players;
        this.teamAccess = teamAccess;
        this.template = template;
    }

    /**
     * All live games the user may see, or every change (including deletions) after {@code since}.
     * The server time is taken before reading so that concurrent writes show up in the next pull.
     */
    public GameSyncResponse gameChanges(Long userId, Instant since) {
        Instant serverTime = Instant.now();
        List<Game> changed = since == null
                ? games.findVisibleAndDeletedFalse(userId)
                : games.findVisibleAndServerModifiedAtAfter(userId, since);
        return new GameSyncResponse(serverTime, changed.stream().map(GameResponse::from).toList());
    }

    public NoteSyncResponse noteChanges(Long userId, Instant since) {
        Instant serverTime = Instant.now();
        List<PlayerNote> changed = since == null
                ? notes.findVisibleAndDeletedFalse(userId)
                : notes.findVisibleAndServerModifiedAtAfter(userId, since);
        return new NoteSyncResponse(serverTime, changed.stream().map(NoteResponse::from).toList());
    }

    /**
     * Creates or replaces a game; the response is always the version the server keeps. The creator stays
     * the same when a teammate edits the game.
     */
    @Transactional
    public GameResponse upsertGame(Long userId, UUID id, GameRequest request) {
        teamAccess.requireMembership(userId, request.teamId());
        Optional<Game> existing = games.findById(id);
        if (existing.isPresent()) {
            teamAccess.requireAccess(userId, existing.get());
            if (existing.get().updatedAt().isAfter(request.updatedAt())) {
                return GameResponse.from(existing.get());
            }
        }
        Stream.of(request.homeAttackId(), request.homeDefenseId(), request.awayAttackId(), request.awayDefenseId())
                .forEach(playerId -> rejectForeignPlayer(playerId, userId));
        // Tombstones only need to carry the deletion, not the details, the title or the players.
        boolean deleted = request.deleted();
        Game game = new Game(
                id, existing.map(Game::userId).orElse(userId), request.teamId(),
                deleted ? "" : request.title().strip(), request.playedAt(), request.format(),
                deleted ? null : request.homeAttackId(), deleted ? null : request.homeDefenseId(),
                deleted ? null : request.awayAttackId(), deleted ? null : request.awayDefenseId(),
                request.scoreHome(), request.scoreAway(), deleted ? "{}" : request.data(), deleted,
                request.updatedAt(), Instant.now());
        return GameResponse.from(existing.isPresent() ? template.update(game) : template.insert(game));
    }

    /**
     * Creates or replaces a note; the response is always the version the server keeps. The creator stays
     * the same when a teammate edits the note.
     */
    @Transactional
    public NoteResponse upsertNote(Long userId, UUID id, NoteRequest request) {
        teamAccess.requireMembership(userId, request.teamId());
        Optional<PlayerNote> existing = notes.findById(id);
        if (existing.isPresent()) {
            teamAccess.requireAccess(userId, existing.get());
            if (existing.get().updatedAt().isAfter(request.updatedAt())) {
                return NoteResponse.from(existing.get());
            }
        }
        rejectForeignPlayer(request.playerId(), userId);
        if (request.gameId() != null) {
            games.findById(request.gameId())
                    .filter(game -> !teamAccess.canAccess(userId, game))
                    .ifPresent(game -> {
                        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown game");
                    });
        }
        // A tombstone keeps nothing of what the note said.
        boolean deleted = request.deleted();
        PlayerNote note = new PlayerNote(
                id, existing.map(PlayerNote::userId).orElse(userId), request.teamId(), request.playerId(),
                request.gameId(), request.kind(), deleted ? "" : request.area().strip(),
                deleted ? "" : request.text().strip(), request.source(), request.insightKey(), request.createdAt(),
                deleted, request.updatedAt(), Instant.now());
        return NoteResponse.from(existing.isPresent() ? template.update(note) : template.insert(note));
    }

    /** A player the server does not know yet is fine (pushed later); one the user has no access to is not. */
    private void rejectForeignPlayer(UUID playerId, Long userId) {
        if (playerId != null) {
            players.findById(playerId)
                    .filter(player -> !teamAccess.canAccess(userId, player))
                    .ifPresent(player -> {
                        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown player");
                    });
        }
    }
}
