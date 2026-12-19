package de.foosball.tracker.limits;

import de.foosball.tracker.config.LimitProperties.Limit;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Counts attempts per key (an account, an address) in a fixed window and refuses further ones once
 * the limit is reached – against guessing passwords and join codes. Kept in memory: after a restart
 * counting starts afresh, which is good enough for a single instance.
 */
public class AttemptLimiter {

    /** Above this many keys, windows that are over are dropped. */
    private static final int PRUNE_ABOVE = 10_000;
    /** If that is not enough (many addresses at once), counting starts afresh rather than filling the memory. */
    private static final int MAX_KEYS = 100_000;

    private final int attempts;
    private final Duration window;
    private final Clock clock;
    private final ConcurrentHashMap<String, Window> windows = new ConcurrentHashMap<>();

    private record Window(Instant start, int count) {
    }

    public AttemptLimiter(Limit limit) {
        this(limit, Clock.systemUTC());
    }

    AttemptLimiter(Limit limit, Clock clock) {
        this.attempts = limit.attempts();
        this.window = limit.window();
        this.clock = clock;
    }

    /** Refuses with 429 while the key has used up its attempts. */
    public void check(String key) {
        Instant now = clock.instant();
        Window current = windows.get(key);
        if (current != null && current.count() >= attempts && now.isBefore(end(current))) {
            throw new TooManyAttemptsException(Duration.between(now, end(current)));
        }
    }

    /** Counts an attempt, e.g. a wrong password. */
    public void record(String key) {
        Instant now = clock.instant();
        windows.compute(key, (k, current) -> current == null || !now.isBefore(end(current))
                ? new Window(now, 1)
                : new Window(current.start(), current.count() + 1));
        if (windows.size() > PRUNE_ABOVE) {
            windows.values().removeIf(w -> !now.isBefore(end(w)));
            if (windows.size() > MAX_KEYS) {
                windows.clear();
            }
        }
    }

    /** Forgets the key, e.g. after a successful login. */
    public void reset(String key) {
        windows.remove(key);
    }

    private Instant end(Window w) {
        return w.start().plus(window);
    }
}
