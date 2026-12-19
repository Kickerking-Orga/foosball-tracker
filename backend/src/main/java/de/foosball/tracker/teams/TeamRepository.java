package de.foosball.tracker.teams;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jdbc.repository.query.Modifying;
import org.springframework.data.jdbc.repository.query.Query;
import org.springframework.data.repository.ListCrudRepository;

/**
 * Members are added and removed one by one instead of saving the whole team, so concurrent joins do
 * not overwrite each other.
 */
public interface TeamRepository extends ListCrudRepository<Team, UUID> {

    /** Join codes are stored upper-case, so callers must normalize before looking up. */
    Optional<Team> findByJoinCode(String joinCode);

    boolean existsByJoinCode(String joinCode);

    @Query("""
            SELECT team.* FROM team JOIN team_member ON team_member.team_id = team.id
            WHERE team_member.user_id = :userId ORDER BY team.created_at""")
    List<Team> findByMember(Long userId);

    /** Empty if the user is not a member of the team. */
    @Query("SELECT member_role FROM team_member WHERE team_id = :teamId AND user_id = :userId")
    Optional<String> findRole(UUID teamId, Long userId);

    @Modifying
    @Query("""
            INSERT INTO team_member (team_id, user_id, member_role, joined_at)
            VALUES (:teamId, :userId, :role, :joinedAt)""")
    void addMember(UUID teamId, Long userId, String role, Instant joinedAt);

    @Modifying
    @Query("DELETE FROM team_member WHERE team_id = :teamId AND user_id = :userId")
    void removeMember(UUID teamId, Long userId);

    @Modifying
    @Query("UPDATE team SET join_code = :joinCode WHERE id = :id")
    void updateJoinCode(UUID id, String joinCode);

    // The items of a deleted team go back to their creators. The new server time makes the devices
    // pull them again.

    @Modifying
    @Query("UPDATE scouted_player SET team_id = NULL, server_modified_at = :now WHERE team_id = :teamId")
    void releasePlayers(UUID teamId, Instant now);

    @Modifying
    @Query("UPDATE scouting_recording SET team_id = NULL, server_modified_at = :now WHERE team_id = :teamId")
    void releaseRecordings(UUID teamId, Instant now);

    @Modifying
    @Query("UPDATE game SET team_id = NULL, server_modified_at = :now WHERE team_id = :teamId")
    void releaseGames(UUID teamId, Instant now);

    @Modifying
    @Query("UPDATE player_note SET team_id = NULL, server_modified_at = :now WHERE team_id = :teamId")
    void releaseNotes(UUID teamId, Instant now);
}
