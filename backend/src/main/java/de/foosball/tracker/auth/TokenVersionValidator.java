package de.foosball.tracker.auth;

import de.foosball.tracker.user.AppUserRepository;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.OAuth2ErrorCodes;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidatorResult;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Component;

/**
 * Accepts a token only while its account exists and has not logged out everywhere since the token
 * was issued: that raises the account's token version above the one in the token.
 */
@Component
public class TokenVersionValidator implements OAuth2TokenValidator<Jwt> {

    private static final OAuth2TokenValidatorResult REVOKED = OAuth2TokenValidatorResult.failure(
            new OAuth2Error(OAuth2ErrorCodes.INVALID_TOKEN, "The token is no longer valid", null));

    private final AppUserRepository users;

    public TokenVersionValidator(AppUserRepository users) {
        this.users = users;
    }

    @Override
    public OAuth2TokenValidatorResult validate(Jwt jwt) {
        Long userId;
        try {
            userId = TokenService.userId(jwt);
        } catch (NumberFormatException e) {
            return REVOKED;
        }
        // Tokens issued before there were versions carry none and count as version 0.
        int version = jwt.getClaims().get(TokenService.VERSION_CLAIM) instanceof Number n ? n.intValue() : 0;
        return users.findById(userId)
                .filter(user -> user.tokenVersion() == version)
                .map(user -> OAuth2TokenValidatorResult.success())
                .orElse(REVOKED);
    }
}
