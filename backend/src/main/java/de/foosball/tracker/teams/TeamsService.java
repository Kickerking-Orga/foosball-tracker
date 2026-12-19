package de.foosball.tracker.teams;

import de.foosball.tracker.limits.AttemptLimits;
import de.foosball.tracker.user.AppUser;
import de.foosball.tracker.user.AppUserRepository;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.data.jdbc.core.JdbcAggregateTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Teams and their members. Others join with the code the owner passes on; which items a member may
 * read and write decides {@link TeamAccess}.
 */
@Service
public class TeamsService {

    /** Crockford's base32 without I, L, O and U, which are easily mistaken for other characters. */
    private static final String CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    /** 50 random bits, far too many to guess – the more so as wrong codes are limited (see AttemptLimits). */
    private static final int CODE_LENGTH = 10;

    private final TeamRepository teams;
    private final AppUserRepository users;
    private final JdbcAggregateTemplate template;
    private final AttemptLimits limits;
    private final SecureRandom random = new SecureRandom();

    public TeamsService(
            TeamRepository teams, AppUserRepository users, JdbcAggregateTemplate template, AttemptLimits limits) {
        this.teams = teams;
        this.users = users;
        this.template = template;
        this.limits = limits;
    }

    public List<TeamResponse> teams(Long userId) {
        return teams.findByMember(userId).stream().map(team -> toResponse(team, userId)).toList();
    }

    @Transactional
    public TeamResponse create(Long userId, TeamRequest request) {
        Instant now = Instant.now();
        Team team = new Team(
                UUID.randomUUID(), request.name().strip(), generateJoinCode(), now, userId,
                Set.of(new TeamMember(userId, TeamMember.OWNER, now)));
        return toResponse(template.insert(team), userId);
    }

    /**
     * Joining a team again changes nothing. After too many wrong codes from the account or the address,
     * further tries are refused for a while.
     *
     * @param address the client's address
     */
    @Transactional
    public TeamResponse join(Long userId, JoinRequest request, String address) {
        limits.checkJoin(userId, address);
        Optional<Team> found = teams.findByJoinCode(request.code().strip().toUpperCase(Locale.ROOT));
        if (found.isEmpty()) {
            limits.joinFailed(userId, address);
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown code");
        }
        Team team = found.get();
        if (team.roleOf(userId).isEmpty()) {
            teams.addMember(team.id(), userId, TeamMember.MEMBER, Instant.now());
            team = teams.findById(team.id()).orElseThrow();
        }
        return toResponse(team, userId);
    }

    /** A new code makes the old one useless, e.g. after it got into the wrong hands. */
    @Transactional
    public TeamResponse regenerateJoinCode(Long userId, UUID teamId) {
        requireOwner(requireMember(teamId, userId), userId);
        teams.updateJoinCode(teamId, generateJoinCode());
        return toResponse(teams.findById(teamId).orElseThrow(), userId);
    }

    /**
     * The owner removes other members, every other member can only leave. Removing a member keeps all
     * data: the items they created stay with the team. The owner can only leave as the last member,
     * which deletes the team; its items go back to their creators.
     */
    @Transactional
    public void removeMember(Long userId, UUID teamId, Long memberId) {
        Team team = requireMember(teamId, userId);
        boolean leaving = memberId.equals(userId);
        if (!leaving) {
            requireOwner(team, userId);
            if (team.roleOf(memberId).isEmpty()) {
                throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown member");
            }
        }
        if (leaving && team.isOwner(userId)) {
            if (team.members().size() > 1) {
                throw new ResponseStatusException(
                        HttpStatus.CONFLICT, "The owner can only leave as the last member");
            }
            Instant now = Instant.now();
            teams.releasePlayers(teamId, now);
            teams.releaseRecordings(teamId, now);
            teams.releaseGames(teamId, now);
            teams.releaseNotes(teamId, now);
            teams.deleteById(teamId);
        } else {
            teams.removeMember(teamId, memberId);
        }
    }

    /** Teams the user is not in are treated as unknown, so their ids give nothing away. */
    private Team requireMember(UUID teamId, Long userId) {
        return teams.findById(teamId)
                .filter(team -> team.roleOf(userId).isPresent())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown team"));
    }

    private static void requireOwner(Team team, Long userId) {
        if (!team.isOwner(userId)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only the owner of the team can do this");
        }
    }

    private String generateJoinCode() {
        String code;
        do {
            StringBuilder builder = new StringBuilder(CODE_LENGTH);
            for (int i = 0; i < CODE_LENGTH; i++) {
                builder.append(CODE_ALPHABET.charAt(random.nextInt(CODE_ALPHABET.length())));
            }
            code = builder.toString();
        } while (teams.existsByJoinCode(code));
        return code;
    }

    /** Only the owner gets the join code. */
    private TeamResponse toResponse(Team team, Long userId) {
        String role = team.roleOf(userId).orElseThrow();
        Map<Long, String> names = users.findAllById(team.members().stream().map(TeamMember::userId).toList())
                .stream()
                .collect(Collectors.toMap(AppUser::id, AppUser::displayName));
        List<MemberResponse> members = team.members().stream()
                .sorted(Comparator.comparing(TeamMember::joinedAt).thenComparing(TeamMember::userId))
                .map(member -> new MemberResponse(member.userId(), names.get(member.userId()), member.role()))
                .toList();
        return new TeamResponse(
                team.id(), team.name(), role, TeamMember.OWNER.equals(role) ? team.joinCode() : null, members);
    }
}
