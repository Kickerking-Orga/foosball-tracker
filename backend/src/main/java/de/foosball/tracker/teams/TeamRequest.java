package de.foosball.tracker.teams;

import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotBlank;

/**
 * @param name 1 to 60 characters, not counting surrounding whitespace
 */
public record TeamRequest(@NotBlank String name) {

    static final int MAX_NAME_LENGTH = 60;

    @AssertTrue(message = "name must not be longer than 60 characters")
    boolean isNameShortEnough() {
        return name == null || name.strip().length() <= MAX_NAME_LENGTH;
    }
}
