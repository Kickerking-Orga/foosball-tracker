package de.foosball.tracker.teams;

import java.time.Instant;
import org.springframework.data.relational.core.mapping.Column;
import org.springframework.data.relational.core.mapping.Table;

/**
 * @param role {@link #OWNER} (the creator of the team) or {@link #MEMBER}
 */
@Table("team_member")
public record TeamMember(Long userId, @Column("member_role") String role, Instant joinedAt) {

    static final String OWNER = "owner";
    static final String MEMBER = "member";
}
