package de.foosball.tracker.config;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * How many attempts the API allows per window before it answers 429: failed logins and wrong join
 * codes per account and per address, registrations per address.
 */
@ConfigurationProperties("app.limits")
public record LimitProperties(
        Limit loginPerAccount,
        Limit loginPerAddress,
        Limit registerPerAddress,
        Limit joinPerAccount,
        Limit joinPerAddress) {

    public record Limit(int attempts, Duration window) {
    }
}
