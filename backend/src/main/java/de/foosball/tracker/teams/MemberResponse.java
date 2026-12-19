package de.foosball.tracker.teams;

/**
 * @param role "owner" or "member"
 */
public record MemberResponse(Long userId, String displayName, String role) {
}
