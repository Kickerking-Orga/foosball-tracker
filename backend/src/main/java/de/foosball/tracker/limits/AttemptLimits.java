package de.foosball.tracker.limits;

import de.foosball.tracker.config.LimitProperties;
import org.springframework.stereotype.Component;

/** The limiters of the API, one per kind of attempt; see {@link LimitProperties}. */
@Component
public class AttemptLimits {

    private final AttemptLimiter loginPerAccount;
    private final AttemptLimiter loginPerAddress;
    private final AttemptLimiter registerPerAddress;
    private final AttemptLimiter joinPerAccount;
    private final AttemptLimiter joinPerAddress;

    public AttemptLimits(LimitProperties properties) {
        this.loginPerAccount = new AttemptLimiter(properties.loginPerAccount());
        this.loginPerAddress = new AttemptLimiter(properties.loginPerAddress());
        this.registerPerAddress = new AttemptLimiter(properties.registerPerAddress());
        this.joinPerAccount = new AttemptLimiter(properties.joinPerAccount());
        this.joinPerAddress = new AttemptLimiter(properties.joinPerAddress());
    }

    /** Before checking a password: refused while the email or the address made too many failed logins. */
    public void checkLogin(String email, String address) {
        loginPerAccount.check(email);
        loginPerAddress.check(address);
    }

    public void loginFailed(String email, String address) {
        loginPerAccount.record(email);
        loginPerAddress.record(address);
    }

    /** The address may be shared by others, so only the account starts afresh. */
    public void loginSucceeded(String email) {
        loginPerAccount.reset(email);
    }

    /** Every registration counts, also failed ones. */
    public void register(String address) {
        registerPerAddress.check(address);
        registerPerAddress.record(address);
    }

    /** Before looking up a join code: refused while the account or the address tried too many wrong ones. */
    public void checkJoin(Long userId, String address) {
        joinPerAccount.check(userId.toString());
        joinPerAddress.check(address);
    }

    public void joinFailed(Long userId, String address) {
        joinPerAccount.record(userId.toString());
        joinPerAddress.record(address);
    }
}
