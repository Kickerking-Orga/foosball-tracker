package de.foosball.tracker.auth;

public record AuthResponse(String token, UserResponse user) {
}
