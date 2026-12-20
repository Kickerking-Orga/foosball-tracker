package de.foosball.tracker.config;

import java.net.URI;
import java.util.Set;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/** One operator-configured folder. Never take a DAV host or credentials from the client. */
@ConfigurationProperties("app.webdav")
public record WebDavProperties(
        URI folder,
        String username,
        String password,
        Set<Long> allowedUsers,
        @DefaultValue("1073741824") long maxBytes) {

    public boolean enabledFor(Long user) {
        return folder != null && folder.getHost() != null
                && ("https".equals(folder.getScheme())
                    || ("http".equals(folder.getScheme()) && "127.0.0.1".equals(folder.getHost())))
                && folder.getUserInfo() == null && folder.getQuery() == null && folder.getFragment() == null
                && username != null && !username.isBlank() && password != null && !password.isBlank()
                && allowedUsers != null && allowedUsers.contains(user) && maxBytes > 0;
    }

    @Override
    public String toString() {
        return "WebDavProperties[configured=" + (folder != null) + "]";
    }
}
