package de.foosball.tracker.auth;

import de.foosball.tracker.user.AppUser;

public record UserResponse(Long id, String email, String displayName) {

    static UserResponse from(AppUser user) {
        return new UserResponse(user.id(), user.email(), user.displayName());
    }
}
