package de.foosball.tracker.auth;

import de.foosball.tracker.limits.AttemptLimits;
import de.foosball.tracker.user.AppUser;
import de.foosball.tracker.user.AppUserRepository;
import java.time.Instant;
import java.util.Locale;
import java.util.Optional;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class AuthService {

    private final AppUserRepository users;
    private final PasswordEncoder passwordEncoder;
    private final TokenService tokenService;
    private final AttemptLimits limits;
    // Compared against when the email is unknown, so both login failure paths take similar time.
    private final String dummyHash;

    public AuthService(
            AppUserRepository users, PasswordEncoder passwordEncoder, TokenService tokenService,
            AttemptLimits limits) {
        this.users = users;
        this.passwordEncoder = passwordEncoder;
        this.tokenService = tokenService;
        this.limits = limits;
        this.dummyHash = passwordEncoder.encode("not-a-real-password");
    }

    /** @param address the client's address, for limiting registrations */
    @Transactional
    public AuthResponse register(RegisterRequest request, String address) {
        limits.register(address);
        String email = normalize(request.email());
        if (users.existsByEmail(email)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Email already registered");
        }
        AppUser user = users.save(new AppUser(
                null, email, passwordEncoder.encode(request.password()), request.displayName().strip(), Instant.now(),
                0));
        return new AuthResponse(tokenService.issue(user), UserResponse.from(user));
    }

    /**
     * After too many failed logins for the email or from the address, further ones are refused for a
     * while, also with the right password – unknown emails count the same, so nothing is given away.
     *
     * @param address the client's address
     */
    public AuthResponse login(LoginRequest request, String address) {
        String email = normalize(request.email());
        limits.checkLogin(email, address);
        Optional<AppUser> user = users.findByEmail(email);
        String hash = user.map(AppUser::passwordHash).orElse(dummyHash);
        boolean matches = passwordEncoder.matches(request.password(), hash);
        if (user.isEmpty() || !matches) {
            limits.loginFailed(email, address);
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid email or password");
        }
        limits.loginSucceeded(email);
        return new AuthResponse(tokenService.issue(user.get()), UserResponse.from(user.get()));
    }

    /** Every token of the account becomes invalid, also the one of this request. */
    @Transactional
    public void logoutEverywhere(Long userId) {
        users.revokeTokens(userId);
    }

    public UserResponse currentUser(Long userId) {
        return users.findById(userId)
                .map(UserResponse::from)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED));
    }

    private static String normalize(String email) {
        return email.strip().toLowerCase(Locale.ROOT);
    }
}
