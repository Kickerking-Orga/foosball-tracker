package de.foosball.tracker.limits;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.foosball.tracker.config.LimitProperties.Limit;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;

class AttemptLimiterTest {

    /** A clock the test moves on by hand. */
    private static final class ManualClock extends Clock {
        private Instant now = Instant.parse("2026-11-14T12:00:00Z");

        void advance(Duration duration) {
            now = now.plus(duration);
        }

        @Override
        public Instant instant() {
            return now;
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }
    }

    private final ManualClock clock = new ManualClock();
    private final AttemptLimiter limiter = new AttemptLimiter(new Limit(3, Duration.ofMinutes(10)), clock);

    @Test
    void refusesOnceTheAttemptsAreUsedUpUntilTheWindowIsOver() {
        for (int i = 0; i < 3; i++) {
            assertThatCode(() -> limiter.check("a")).doesNotThrowAnyException();
            limiter.record("a");
        }
        clock.advance(Duration.ofMinutes(4));
        assertThatThrownBy(() -> limiter.check("a"))
                .isInstanceOfSatisfying(TooManyAttemptsException.class, e ->
                        assertThat(e.getHeaders().getFirst(HttpHeaders.RETRY_AFTER)).isEqualTo("360"));
        // Other keys are not affected.
        assertThatCode(() -> limiter.check("b")).doesNotThrowAnyException();

        clock.advance(Duration.ofMinutes(6));
        assertThatCode(() -> limiter.check("a")).doesNotThrowAnyException();
    }

    @Test
    void startsAfreshAfterAReset() {
        for (int i = 0; i < 3; i++) {
            limiter.record("a");
        }
        limiter.reset("a");
        assertThatCode(() -> limiter.check("a")).doesNotThrowAnyException();
    }
}
