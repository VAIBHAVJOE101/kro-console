package com.kro.console.settings;

import com.kro.console.access.Person;
import com.kro.console.optimize.Prices;
import com.kro.console.support.Json;
import com.kro.console.support.KroProperties;
import com.kro.console.support.SecretBox;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** What administrators set on the Settings page. Read often, so kept for a few seconds. */
@Repository
public class SettingsStore {
    public static final String GITHUB = "github";
    public static final String EMAIL = "email";
    public static final String TEAMS = "teams";
    public static final String NOTICES = "notices";
    public static final String REQUESTS = "requests";
    public static final String PRICES = "prices";
    private static final long KEEP_MILLIS = 5000;
    private final JdbcClient db;
    private final SecretBox secrets;
    private final KroProperties properties;
    private volatile Snapshot snapshot;

    public SettingsStore(JdbcClient db, SecretBox secrets, KroProperties properties) {
        this.db = db;
        this.secrets = secrets;
        this.properties = properties;
    }

    private record Snapshot(long until, Map<String, String> rows) {}

    /** role is what every member of the organizations gets, on one subscription or, when that is empty, everywhere. secret is encrypted. */
    public record GitHub(boolean enabled, String clientId, String secret, List<String> organizations, String role, String subscription) {
        public GitHub {
            organizations = Objects.requireNonNullElse(organizations, List.of());
        }
    }

    /** security is starttls, tls or none. password is encrypted. */
    public record Email(boolean enabled, String host, int port, String security, String user, String password, String from, List<String> to) {
        public Email {
            to = Objects.requireNonNullElse(to, List.of());
        }
    }

    /** Whoever knows the webhook address can post to the channel, so it is encrypted. host is the part that may be shown. */
    public record Teams(boolean enabled, String webhook, String host) {}

    /** address is where people open the console. events maps an event to its channels. */
    public record Notices(String address, Map<String, List<String>> events) {
        public Notices {
            events = Objects.requireNonNullElse(events, Map.of());
        }
    }

    /** who holds user:id and group:name. Empty means everyone. */
    public record Requests(boolean enabled, List<String> who) {
        public Requests {
            who = Objects.requireNonNullElse(who, List.of());
        }
    }

    private Map<String, String> rows() {
        Snapshot s = snapshot;
        if (s == null || System.currentTimeMillis() > s.until) {
            Map<String, String> found = new HashMap<>();
            db.sql("select id, body from app_setting").query(r -> {
                found.put(r.getString(1), r.getString(2));
            });
            snapshot = s = new Snapshot(System.currentTimeMillis() + KEEP_MILLIS, found);
        }
        return s.rows;
    }

    private <T> T read(String id, Class<T> type, T otherwise) {
        String body = rows().get(id);
        return body == null ? otherwise : Json.read(body, type);
    }

    public void save(String id, Object value, String by) {
        String body = Json.write(value);
        Timestamp now = Timestamp.from(Instant.now());
        db.sql("insert into app_setting (id, body, changed_by, changed_at) values (?, ?, ?, ?) on conflict do nothing").params(id, body, by, now).update();
        db.sql("update app_setting set body = ?, changed_by = ?, changed_at = ? where id = ?").params(body, by, now, id).update();
        snapshot = null;
    }

    /** True while nobody has saved GitHub settings and the environment variables apply. */
    public boolean gitHubFromEnvironment() {
        return !rows().containsKey(GITHUB) && properties.auth().github().configured();
    }

    public GitHub gitHub() {
        KroProperties.GitHub env = properties.auth().github();
        return read(GITHUB, GitHub.class, new GitHub(env.configured(), env.clientId(), null, env.organizations(), env.defaultRole(), ""));
    }

    public String gitHubSecret() {
        return gitHubFromEnvironment() ? properties.auth().github().clientSecret() : open(GITHUB, gitHub().secret);
    }

    public Email email() {
        return read(EMAIL, Email.class, new Email(false, "", 587, "starttls", "", null, "", List.of()));
    }

    public Teams teams() {
        return read(TEAMS, Teams.class, new Teams(false, null, ""));
    }

    public Notices notices() {
        List<String> both = List.of(TEAMS, EMAIL);
        return read(NOTICES, Notices.class, new Notices("", Map.of("critical", both, "requests", both, "changes", List.of(TEAMS), "savings", List.of(TEAMS))));
    }

    public Requests requests() {
        return read(REQUESTS, Requests.class, new Requests(true, List.of()));
    }

    public Prices prices() {
        return read(PRICES, Prices.class, Prices.DEFAULT);
    }

    public boolean mayRequest(Person p) {
        Requests r = requests();
        return r.enabled && !p.service() && (r.who.isEmpty() || r.who.contains("user:" + p.id()) || p.groups().stream().anyMatch(g -> r.who.contains("group:" + g)));
    }

    public String seal(String id, String text) {
        return secrets.seal(text, "settings." + id);
    }

    public String open(String id, String sealed) {
        return sealed == null ? null : secrets.open(sealed, "settings." + id);
    }

    public boolean canStoreSecrets() {
        return secrets.ready();
    }

    /** After a key change the same secrets are encrypted again with the newest key. */
    public void useNewestKey() {
        GitHub g = gitHub();
        if (stale(g.secret)) {
            save(GITHUB, new GitHub(g.enabled, g.clientId, again(GITHUB, g.secret), g.organizations, g.role, g.subscription), "Key change");
        }
        Email e = email();
        if (stale(e.password)) {
            save(EMAIL, new Email(e.enabled, e.host, e.port, e.security, e.user, again(EMAIL, e.password), e.from, e.to), "Key change");
        }
        Teams t = teams();
        if (stale(t.webhook)) {
            save(TEAMS, new Teams(t.enabled, again(TEAMS, t.webhook), t.host), "Key change");
        }
    }

    private boolean stale(String sealed) {
        return sealed != null && !secrets.current(sealed);
    }

    private String again(String id, String sealed) {
        return seal(id, open(id, sealed));
    }
}
