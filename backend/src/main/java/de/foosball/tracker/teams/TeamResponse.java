package de.foosball.tracker.teams;

import java.util.List;
import java.util.UUID;

/**
 * A team as one of its members sees it.
 *
 * @param role     the caller's role: "owner" or "member"
 * @param joinCode only for the owner, null for the other members
 * @param members  in the order they joined, the owner first
 */
public record TeamResponse(UUID id, String name, String role, String joinCode, List<MemberResponse> members) {
}
