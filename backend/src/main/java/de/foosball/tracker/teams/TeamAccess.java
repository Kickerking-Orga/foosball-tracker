package de.foosball.tracker.teams;

import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * Who may read and write a {@link Shareable} item: while it has no team only its creator, otherwise
 * every member of its team, no matter who created it.
 */
@Service
public class TeamAccess {

    /** The same rule as SQL condition on an item table, for the items the user {@code :userId} may see. */
    public static final String VISIBLE_TO_USER = """
            ((team_id IS NULL AND user_id = :userId)
                OR team_id IN (SELECT m.team_id FROM team_member m WHERE m.user_id = :userId))""";

    private final TeamRepository teams;

    public TeamAccess(TeamRepository teams) {
        this.teams = teams;
    }

    public boolean canAccess(Long userId, Shareable item) {
        return item.teamId() == null ? item.userId().equals(userId) : isMember(userId, item.teamId());
    }

    /** To the user, an item without access looks like an id someone else already uses. */
    public void requireAccess(Long userId, Shareable item) {
        if (!canAccess(userId, item)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Id already in use");
        }
    }

    /**
     * An item can only be put into one of the user's teams; null makes it private to its creator.
     * Together with {@link #requireAccess}, the creator can share a private item, and members can move a
     * team item to another of their teams or back to its creator.
     */
    public void requireMembership(Long userId, UUID teamId) {
        if (teamId != null && !isMember(userId, teamId)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Not a member of this team");
        }
    }

    private boolean isMember(Long userId, UUID teamId) {
        return teams.findRole(teamId, userId).isPresent();
    }
}
