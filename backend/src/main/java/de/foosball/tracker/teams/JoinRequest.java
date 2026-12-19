package de.foosball.tracker.teams;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/**
 * @param code the join code the owner passed on, in any case
 */
public record JoinRequest(@NotBlank @Size(max = 16) String code) {
}
